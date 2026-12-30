# AGENTS.md

## 项目

Hugo 静态个人主页（Hugo 0.171.2 extended），部署到 GitHub Pages。

## 改完必须构建

任何改动完成后，在仓库根目录运行：

```bash
npm run build
```

`npm run build` 会先执行 `npm run geo:build` 重新生成到访城市边界，再执行 `hugo --minify`。构建通过才算完成。

- 首次克隆仓库后先运行 `npm ci` 安装 `mapshaper`（`package.json` 中唯一的 devDependency）。
- 改动 `data/star_places.json` 后必须重新生成边界，并把更新后的 `static/assets/geo/visited-cities.json` 一起提交。
- 只改文案/样式/模板时，`npm run build` 同样适用（`geo:build` 会优先用 `.cache/`，结果一致）。

## CI 与部署

- GitHub Actions（`.github/workflows/deploy-pages.yml`）只跑 Hugo 构建，不安装 Node、不执行 `geo:build`；城市边界使用仓库里提交的 `static/assets/geo/visited-cities.json`。
- 部署依赖仓库 Secrets：`AMAP_KEY`、`AMAP_SECURITY_CODE`。

## 本地开发

- `npm run dev`：生成边界后启动 Hugo 本地服务（http://127.0.0.1:1313/）。
- 本地高德密钥放在 `data/map.yml`（已被 `.gitignore` 忽略，不要提交）；格式见 `data/map.example.yml`。也可以用环境变量 `AMAP_KEY` / `AMAP_SECURITY_CODE`。
