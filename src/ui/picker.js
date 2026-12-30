import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  bevExtent,
  hitCell,
  laeaToWgs84,
  wgs84ToLaea,
} from "../geo/bev.js";

function cellCornerLatLngs(minE, minN, maxE, maxN) {
  return [
    [minE, minN],
    [maxE, minN],
    [maxE, maxN],
    [minE, maxN],
  ].map(([east, north]) => {
    const [lon, lat] = laeaToWgs84(east, north);
    return [lat, lon];
  });
}

function cellCenter(hitE, hitN, sizeM) {
  const [lon, lat] = laeaToWgs84(hitE + sizeM / 2, hitN + sizeM / 2);
  return { lat, lon };
}

export function openLocationPicker({ lat, lon, sizeM, onConfirm }) {
  const overlay = document.createElement("div");
  overlay.id = "picker";
  overlay.innerHTML = `
    <div class="picker-card">
      <h2>Pick grid cell</h2>
      <div id="picker-map"></div>
      <p class="picker-coords"></p>
      <div class="row">
        <button type="button" id="picker-cancel">Cancel</button>
        <button type="button" id="picker-use">Use cell</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  let picked = hitCell(lat, lon, sizeM);
  const coordsEl = overlay.querySelector(".picker-coords");
  const map = L.map(overlay.querySelector("#picker-map"), {
    center: [lat, lon],
    zoom: 14,
  });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  }).addTo(map);

  const gridLayer = L.layerGroup().addTo(map);
  const selectLayer = L.layerGroup().addTo(map);

  function writeCoords() {
    const extent = bevExtent(
      cellCenter(picked.hitE, picked.hitN, sizeM).lat,
      cellCenter(picked.hitE, picked.hitN, sizeM).lon,
      sizeM,
    );
    coordsEl.textContent = `cell ${picked.hitE} ${picked.hitN} · ${sizeM} m · ${extent.minX}–${extent.maxX} E, ${extent.minY}–${extent.maxY} N`;
  }

  function drawSelection() {
    selectLayer.clearLayers();
    L.polygon(
      cellCornerLatLngs(
        picked.hitE,
        picked.hitN,
        picked.hitE + sizeM,
        picked.hitN + sizeM,
      ),
      {
        color: "#c4a15a",
        weight: 2,
        fillColor: "#c4a15a",
        fillOpacity: 0.22,
      },
    ).addTo(selectLayer);
    writeCoords();
  }

  function drawGrid() {
    gridLayer.clearLayers();
    const bounds = map.getBounds();
    const corners = [
      wgs84ToLaea(bounds.getWest(), bounds.getSouth()),
      wgs84ToLaea(bounds.getEast(), bounds.getSouth()),
      wgs84ToLaea(bounds.getWest(), bounds.getNorth()),
      wgs84ToLaea(bounds.getEast(), bounds.getNorth()),
    ];
    let minE = Infinity;
    let maxE = -Infinity;
    let minN = Infinity;
    let maxN = -Infinity;
    for (const [east, north] of corners) {
      if (east < minE) minE = east;
      if (east > maxE) maxE = east;
      if (north < minN) minN = north;
      if (north > maxN) maxN = north;
    }
    const e0 = Math.floor(minE / sizeM) * sizeM;
    const n0 = Math.floor(minN / sizeM) * sizeM;
    const e1 = Math.ceil(maxE / sizeM) * sizeM;
    const n1 = Math.ceil(maxN / sizeM) * sizeM;
    for (let east = e0; east < e1; east += sizeM) {
      for (let north = n0; north < n1; north += sizeM) {
        L.polygon(cellCornerLatLngs(east, north, east + sizeM, north + sizeM), {
          color: "#9aa38c",
          weight: 1,
          fill: false,
        }).addTo(gridLayer);
      }
    }
  }

  map.on("click", (event) => {
    picked = hitCell(event.latlng.lat, event.latlng.lng, sizeM);
    drawSelection();
  });
  map.on("moveend", drawGrid);

  function close() {
    map.remove();
    overlay.remove();
  }

  overlay.querySelector("#picker-cancel").addEventListener("click", close);
  overlay.querySelector("#picker-use").addEventListener("click", () => {
    const center = cellCenter(picked.hitE, picked.hitN, sizeM);
    close();
    onConfirm(center.lat, center.lon);
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) close();
  });

  requestAnimationFrame(() => {
    map.invalidateSize();
    drawGrid();
    drawSelection();
  });
}
