(function (global) {
  "use strict";

  var DEFAULT_MAP_STYLE = "amap://styles/86542cfa567b2775c8e02347560c2abb";
  var DEFAULT_VIEW = { zoom: 4, center: [105.0, 35.0] };
  var REGION_STYLE = {
    fillColor: "#339af0",
    fillOpacity: 0.28,
    strokeColor: "#1971c2",
    strokeOpacity: 0.7
  };

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // 把 Star 数据归一化成地图只需要的字段，过滤掉坐标非法的脏数据
  function normalizeStarPlace(raw) {
    raw = raw || {};
    var lng = Number(raw.lng);
    var lat = Number(raw.lat);
    if (!isFinite(lng) || !isFinite(lat)) {
      return null;
    }
    return {
      name: raw.name || "未命名地点",
      city: raw.city || "",
      note: raw.note || "",
      lng: lng,
      lat: lat
    };
  }

  /* ---------- 信息卡 ---------- */

  function buildInfoHtml(place) {
    var meta = place.city
      ? '<div class="map-info-meta">' + escapeHtml(place.city) + "</div>"
      : "";
    var note = place.note
      ? '<div class="map-info-note">' + escapeHtml(place.note) + "</div>"
      : "";
    return (
      '<div class="map-info">' +
        '<div class="map-info-card">' +
          '<button type="button" class="map-info-close" aria-label="关闭地点信息">&times;</button>' +
          '<div class="map-info-body">' +
            '<div class="map-info-heading">' +
              '<div class="map-info-title">' + escapeHtml(place.name) + "</div>" +
            "</div>" +
            meta +
            note +
          "</div>" +
        "</div>" +
        '<div class="map-info-pointer" aria-hidden="true"></div>' +
      "</div>"
    );
  }

  function createInfoCard(AMap, map) {
    var infoWindow = new AMap.InfoWindow({
      isCustom: true,
      offset: new AMap.Pixel(0, -18),
      autoMove: false
    });

    function close() {
      infoWindow.close();
    }

    function open(place) {
      infoWindow.setContent(buildInfoHtml(place));
      infoWindow.open(map, [place.lng, place.lat]);
      var closeBtn = document.querySelector(".map-info-close");
      if (closeBtn) {
        closeBtn.addEventListener("click", close);
      }
    }

    ["mousewheel", "zoomstart", "zoomchange", "zoomend"].forEach(function (eventName) {
      map.on(eventName, close);
    });

    return { open: open, close: close };
  }

  /* ---------- 到访城市填充层 ---------- */

  function createRegionLayer(AMap, map, geoUrl) {
    if (!geoUrl || typeof global.fetch !== "function") {
      return;
    }

    global.fetch(geoUrl)
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (geo) {
        if (!geo || !geo.features) {
          return;
        }
        var polygons = [];
        geo.features.forEach(function (feature) {
          var geom = feature.geometry || {};
          var parts = geom.type === "Polygon" ? [geom.coordinates]
            : geom.type === "MultiPolygon" ? geom.coordinates : [];
          parts.forEach(function (rings) {
            polygons.push(new AMap.Polygon({
              path: rings,
              fillColor: REGION_STYLE.fillColor,
              fillOpacity: REGION_STYLE.fillOpacity,
              strokeColor: REGION_STYLE.strokeColor,
              strokeOpacity: REGION_STYLE.strokeOpacity,
              strokeWeight: 1.4,
              zIndex: 10,
              bubble: true,
              clickable: false
            }));
          });
        });
        if (polygons.length) {
          map.add(polygons);
        }
      })
      .catch(function () {});
  }

  /* ---------- Star 聚合层 ---------- */

  function coordKey(lng, lat) {
    return lng.toFixed(6) + "," + lat.toFixed(6);
  }

  function clusterMarkerSize(count) {
    var safeCount = Math.max(1, Number(count) || 1);
    var scaled = 26 + Math.round(7 * Math.log(safeCount) / Math.LN10);
    return Math.max(28, Math.min(38, scaled));
  }

  function createStarLayer(AMap, map, places, handlers) {
    if (!places.length) {
      return;
    }

    var placesByCoord = {};
    var points = places.map(function (place) {
      var key = coordKey(place.lng, place.lat);
      if (!placesByCoord[key]) {
        placesByCoord[key] = place;
      }
      return { lnglat: [place.lng, place.lat], place: place };
    });
    var boundClusters = new WeakSet();
    var boundMarkers = new WeakSet();

    function resolvePlace(marker, context) {
      if (context.data && context.data.place) {
        return context.data.place;
      }
      var position = marker.getPosition();
      return placesByCoord[coordKey(position.lng, position.lat)];
    }

    new AMap.MarkerCluster(map, points, {
      gridSize: 56,
      maxZoom: 15,
      averageCenter: true,
      clusterByZoomChange: false,
      renderClusterMarker: function (context) {
        var marker = context.marker;
        var size = clusterMarkerSize(context.count);
        marker.setContent(
          '<div class="amap-cluster" style="width:' + size + "px;height:" + size + 'px">' +
            context.count +
          "</div>"
        );
        marker.setOffset(new AMap.Pixel(-size / 2, -size / 2));
        if (boundClusters.has(marker)) {
          return;
        }
        boundClusters.add(marker);
        marker.on("click", function () {
          handlers.onClusterClick(marker.getPosition());
        });
      },
      renderMarker: function (context) {
        var marker = context.marker;
        marker.setContent('<div class="amap-pin"></div>');
        marker.setOffset(new AMap.Pixel(-7, -7));
        if (boundMarkers.has(marker)) {
          return;
        }
        var place = resolvePlace(marker, context);
        if (!place) {
          return;
        }
        boundMarkers.add(marker);
        marker.on("click", function () {
          handlers.onSelect(place);
        });
      }
    });
  }

  /* ---------- 页面装配 ---------- */

  function placesBounds(AMap, places) {
    var minLng = Infinity;
    var minLat = Infinity;
    var maxLng = -Infinity;
    var maxLat = -Infinity;
    places.forEach(function (place) {
      minLng = Math.min(minLng, place.lng);
      maxLng = Math.max(maxLng, place.lng);
      minLat = Math.min(minLat, place.lat);
      maxLat = Math.max(maxLat, place.lat);
    });
    if (!isFinite(minLng)) {
      return null;
    }
    return new AMap.Bounds(
      new AMap.LngLat(minLng, minLat),
      new AMap.LngLat(maxLng, maxLat)
    );
  }

  // 桌面保持全国默认视角；窄屏按 Star 分布自适应，避免东边聚合点被裁掉
  function applyInitialView(AMap, map, places, view, immediate) {
    if (global.innerWidth < 768) {
      var bounds = placesBounds(AMap, places);
      if (bounds) {
        var fit = map.getFitZoomAndCenterByBounds(bounds, [48, 48, 48, 48], view.zoom);
        map.setZoomAndCenter(fit[0], fit[1], immediate);
        return;
      }
    }
    map.setZoomAndCenter(view.zoom, view.center, immediate);
  }

  // 地图固定贴住导航栏底部（导航栏高度随断点变化，所以由布局同步）
  function syncMapTopOffset() {
    var mapCard = document.querySelector(".map-card");
    var navbar = document.querySelector(".site-navbar");
    if (!mapCard || !navbar) {
      return;
    }

    function apply() {
      var navHeight = navbar.offsetHeight;
      if (navHeight > 0) {
        mapCard.style.top = navHeight + "px";
      }
    }

    apply();
    global.addEventListener("resize", apply);
    global.addEventListener("load", apply);
  }

  function fail(container, err) {
    if (global.console) {
      global.console.error("[map] 加载失败", err);
    }
    var resetBtn = document.querySelector('[data-role="map-reset"]');
    if (resetBtn) {
      resetBtn.hidden = true;
    }
    var detail = err && err.message ? err.message : err;
    container.innerHTML =
      '<div class="map-error"><strong>地图加载失败</strong><br>' +
      '本地预览如果报错，请到高德控制台把 <code>127.0.0.1</code> / <code>localhost</code> 加入该 Key 的域名白名单。' +
      '<div class="map-error-detail">' + escapeHtml(detail) + "</div></div>";
  }

  function setup(AMap, container, places, config) {
    var view = config.view || DEFAULT_VIEW;
    var map = new AMap.Map(container, {
      zoom: view.zoom,
      center: view.center,
      mapStyle: config.mapStyle || DEFAULT_MAP_STYLE,
      viewMode: "2D"
    });
    map.addControl(new AMap.Scale());

    var infoCard = createInfoCard(AMap, map);

    createRegionLayer(AMap, map, config.geoUrl);
    createStarLayer(AMap, map, places, {
      onSelect: function (place) {
        infoCard.open(place);
      },
      onClusterClick: function (position) {
        infoCard.close();
        map.setZoomAndCenter(Math.min(map.getZoom() + 2, 16), position);
      }
    });

    applyInitialView(AMap, map, places, view, true);

    var resetBtn = document.querySelector('[data-role="map-reset"]');
    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        infoCard.close();
        applyInitialView(AMap, map, places, view, false);
      });
    }

    var resizeTimer = null;
    global.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        map.resize();
      }, 200);
    });
  }

  function init(config) {
    config = config || {};
    var container = document.querySelector(config.container || "#map-container");
    if (!container) {
      return;
    }

    syncMapTopOffset();

    var places = (config.starPlaces || [])
      .map(normalizeStarPlace)
      .filter(Boolean);
    var started = false;

    function start() {
      if (started) {
        return;
      }
      started = true;
      if (typeof global.AMapLoader === "undefined") {
        fail(container, "AMapLoader 未加载，请检查 loader.js 是否被正确引入");
        return;
      }
      global.AMapLoader.load({
        key: config.key,
        version: "2.0",
        plugins: ["AMap.Scale", "AMap.MarkerCluster"]
      })
        .then(function (AMap) {
          setup(AMap, container, places, config);
        })
        .catch(function (err) {
          fail(container, err);
        });
    }

    // 懒加载：地图容器进入/临近视口后再初始化 WebGL 地图
    if (typeof global.IntersectionObserver === "function") {
      var observer = new global.IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
          if (entries[i].isIntersecting) {
            observer.disconnect();
            start();
            break;
          }
        }
      }, { rootMargin: "200px 0px" });
      observer.observe(container);
    } else {
      start();
    }
  }

  // 显式入口：由模板调用 FootprintMap.init({ container, key, geoUrl, starPlaces })
  global.FootprintMap = { init: init };
})(window);
