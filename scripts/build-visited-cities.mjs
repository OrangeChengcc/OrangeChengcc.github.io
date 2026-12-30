#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATAV_BASE =
  process.env.DATAV_BASE_URL || "https://geo.datav.aliyun.com/areas_v3/bound";
const CACHE_DIR = path.join(ROOT, ".cache", "visited-cities");
const DATAV_CACHE_DIR = path.join(CACHE_DIR, "datav");
const RAW_PATH = path.join(CACHE_DIR, "selected-cities.raw.json");
const TEMP_OUTPUT = path.join(CACHE_DIR, "visited-cities.tmp.json");
const OUTPUT = path.join(ROOT, "static", "assets", "geo", "visited-cities.json");
const REFRESH = process.env.GEO_REFRESH === "1";
const DIRECT_PROVINCE_ADCODES = new Set([
  "110000",
  "120000",
  "310000",
  "500000",
  "710000",
  "810000",
  "820000"
]);

class CityResolutionError extends Error {}

function normalizeName(value) {
  return String(value || "").replace(/\s+/g, "");
}

function aliasesFor(name) {
  const raw = normalizeName(name);
  const aliases = new Set();
  if (!raw) {
    return aliases;
  }

  aliases.add(raw);
  aliases.add(
    raw.replace(
      /(特别行政区|维吾尔自治区|壮族自治区|回族自治区|自治区|省|市|林区|地区|盟)$/,
      ""
    )
  );

  if (raw.endsWith("自治州")) {
    const withoutSuffix = raw.replace(/自治州$/, "");
    aliases.add(withoutSuffix);
    let trimmed = withoutSuffix;
    let previous = "";
    while (trimmed !== previous) {
      previous = trimmed;
      trimmed = trimmed.replace(/[\u4e00-\u9fa5]{1,4}族$/, "");
    }
    aliases.add(trimmed);
  }

  aliases.delete("");
  return aliases;
}

function readStarCities() {
  const stars = JSON.parse(
    fs.readFileSync(path.join(ROOT, "data", "star_places.json"), "utf8")
  );
  const cities = new Set();

  for (const place of stars) {
    const city = normalizeName(place && place.city);
    if (city) {
      cities.add(city);
    }
  }

  return [...cities].sort((a, b) => a.localeCompare(b, "zh-CN"));
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { "user-agent": "hugo-home-page-geo-builder/1.0" },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
}

async function fetchCachedJson(filename) {
  const cachePath = path.join(DATAV_CACHE_DIR, filename);

  if (!REFRESH) {
    try {
      return JSON.parse(await fsp.readFile(cachePath, "utf8"));
    } catch {
    }
  }

  const url = `${DATAV_BASE}/${filename}`;
  let lastError = null;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const data = await fetchJson(url);
      await fsp.mkdir(DATAV_CACHE_DIR, { recursive: true });
      await fsp.writeFile(cachePath, JSON.stringify(data));
      return data;
    } catch (error) {
      lastError = error;
      if (attempt < 3) {
        await wait(attempt * 500);
      }
    }
  }

  throw new Error(`下载 ${url} 失败：${lastError && lastError.message}`);
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function run() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(items[index], index);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => run())
  );
  return results;
}

function toCatalogEntry(feature) {
  const properties = feature.properties || {};
  return {
    adcode: String(properties.adcode || ""),
    name: properties.name || "",
    aliases: aliasesFor(properties.name),
    feature
  };
}

async function loadBoundaryCatalog() {
  const china = await fetchCachedJson("100000_full.json");
  const provinceFeatures = (china.features || []).filter(
    (feature) =>
      feature.geometry &&
      feature.properties &&
      feature.properties.level === "province" &&
      feature.properties.name &&
      feature.properties.adcode
  );

  const provinceEntries = provinceFeatures.map(toCatalogEntry);
  const provincesToExpand = provinceEntries.filter(
    (entry) => !DIRECT_PROVINCE_ADCODES.has(entry.adcode)
  );
  const failedProvinces = [];

  const fetched = await mapWithConcurrency(
    provincesToExpand,
    4,
    async (entry) => {
      try {
        const data = await fetchCachedJson(`${entry.adcode}_full.json`);
        return (data.features || []).filter(
          (feature) =>
            feature.geometry &&
            feature.properties &&
            feature.properties.name &&
            feature.properties.adcode
        );
      } catch (error) {
        failedProvinces.push(`${entry.name}（${error.message}）`);
        return [];
      }
    }
  );

  const cityEntries = fetched
    .flat()
    .filter((feature) => feature.properties.level !== "province")
    .map(toCatalogEntry);

  return { provinceEntries, cityEntries, failedProvinces };
}

function resolveCity(city, catalog) {
  const wanted = normalizeName(city);
  const directProvince = catalog.provinceEntries.find(
    (entry) =>
      DIRECT_PROVINCE_ADCODES.has(entry.adcode) && entry.aliases.has(wanted)
  );
  if (directProvince) {
    return directProvince;
  }

  const exactCities = catalog.cityEntries.filter((entry) =>
    entry.aliases.has(wanted)
  );
  if (exactCities.length === 1) {
    return exactCities[0];
  }
  if (exactCities.length > 1) {
    throw new CityResolutionError(
      `城市“${city}”匹配到多个行政区：${exactCities
        .map((entry) => entry.name)
        .join("、")}`
    );
  }

  const exactProvince = catalog.provinceEntries.find((entry) =>
    entry.aliases.has(wanted)
  );
  if (exactProvince) {
    return exactProvince;
  }

  if (wanted.length >= 2) {
    const prefixCities = catalog.cityEntries.filter((entry) =>
      [...entry.aliases].some(
        (alias) => alias.startsWith(wanted) && alias.length > wanted.length
      )
    );
    const unique = [
      ...new Map(prefixCities.map((entry) => [entry.adcode, entry])).values()
    ];
    if (unique.length === 1) {
      return unique[0];
    }
  }

  const failedHint = catalog.failedProvinces.length
    ? `；以下省级边界下载失败：${catalog.failedProvinces.join("、")}`
    : "";
  throw new CityResolutionError(
    `无法把城市“${city}”映射到 DataV 行政区边界${failedHint}`
  );
}

function resolveMapshaperBin() {
  const require = createRequire(import.meta.url);
  const packagePath = require.resolve("mapshaper/package.json");
  const packageJson = JSON.parse(fs.readFileSync(packagePath, "utf8"));
  const bin =
    typeof packageJson.bin === "string"
      ? packageJson.bin
      : packageJson.bin && packageJson.bin.mapshaper;
  if (!bin) {
    throw new Error("找不到 mapshaper 命令行入口");
  }
  return path.join(path.dirname(packagePath), bin);
}

function runMapshaper(inputPath, outputPath) {
  const result = spawnSync(
    process.execPath,
    [
      resolveMapshaperBin(),
      inputPath,
      "-clean",
      "gap-width=2km",
      "-dissolve",
      "-simplify",
      "15%",
      "keep-shapes",
      "-o",
      "format=geojson",
      "precision=0.0001",
      "geojson-type=FeatureCollection",
      outputPath
    ],
    { cwd: ROOT, encoding: "utf8" }
  );

  if (result.status !== 0) {
    throw new Error(
      `mapshaper 执行失败：${(result.stderr || result.stdout || "").trim()}`
    );
  }
}

async function build() {
  const cities = readStarCities();
  if (!cities.length) {
    throw new Error("没有从数据文件中读到任何城市");
  }

  const catalog = await loadBoundaryCatalog();
  const resolved = cities.map((city) => ({
    sourceCity: city,
    entry: resolveCity(city, catalog)
  }));

  const uniqueTargets = [
    ...new Map(resolved.map((item) => [item.entry.adcode, item])).values()
  ];

  const features = uniqueTargets.map(({ sourceCity, entry }) => ({
    type: "Feature",
    properties: {
      name: entry.name,
      adcode: entry.adcode,
      sourceCity
    },
    geometry: entry.feature.geometry
  }));

  await fsp.mkdir(CACHE_DIR, { recursive: true });
  await fsp.writeFile(
    RAW_PATH,
    JSON.stringify({ type: "FeatureCollection", features })
  );
  await fsp.rm(TEMP_OUTPUT, { force: true });
  runMapshaper(RAW_PATH, TEMP_OUTPUT);

  const geo = JSON.parse(await fsp.readFile(TEMP_OUTPUT, "utf8"));
  if (geo.type !== "FeatureCollection" || !geo.features || !geo.features.length) {
    throw new Error("mapshaper 没有生成有效的 GeoJSON");
  }

  geo.features.forEach((feature) => {
    if (
      !feature.geometry ||
      !["Polygon", "MultiPolygon"].includes(feature.geometry.type)
    ) {
      throw new Error("mapshaper 输出了非面状边界");
    }
    feature.properties = { name: "visited-cities" };
  });

  await fsp.mkdir(path.dirname(OUTPUT), { recursive: true });
  await fsp.writeFile(OUTPUT, JSON.stringify(geo));

  const renamed = uniqueTargets
    .filter(({ sourceCity, entry }) => sourceCity !== entry.name.replace(/市$/, ""))
    .map(({ sourceCity, entry }) => `${sourceCity}→${entry.name}`);
  console.log(`[geo] 已生成 ${uniqueTargets.length} 个到访城市边界`);
  if (renamed.length) {
    console.log(`[geo] 城市映射：${renamed.join("、")}`);
  }
  const size = fs.statSync(OUTPUT).size;
  console.log(
    `[geo] 写入 ${path.relative(ROOT, OUTPUT)}（${(size / 1024).toFixed(1)} KB）`
  );
}

const hasExistingOutput = fs.existsSync(OUTPUT);

try {
  await build();
} catch (error) {
  if (error instanceof CityResolutionError) {
    console.error(`[geo] ${error.message}`);
    process.exit(1);
  }
  if (hasExistingOutput) {
    console.warn(
      `[geo] 自动生成失败，继续使用现有边界文件：${error.message}`
    );
  } else {
    console.error(`[geo] 自动生成失败：${error.message}`);
    process.exit(1);
  }
}
