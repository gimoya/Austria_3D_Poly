import L from "leaflet";
import "leaflet/dist/leaflet.css";

export function openLocationPicker({ lat, lon, onConfirm }) {
  const overlay = document.createElement("div");
  overlay.id = "picker";
  overlay.innerHTML = `
    <div class="picker-card">
      <h2>Pick location</h2>
      <div id="picker-map"></div>
      <p class="picker-coords">${lat.toFixed(6)}, ${lon.toFixed(6)}</p>
      <div class="row">
        <button type="button" id="picker-cancel">Cancel</button>
        <button type="button" id="picker-use">Use location</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  let pickedLat = lat;
  let pickedLon = lon;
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

  const marker = L.circleMarker([lat, lon], {
    radius: 8,
    color: "#c4a15a",
    weight: 2,
    fillColor: "#c4a15a",
    fillOpacity: 0.85,
  }).addTo(map);

  map.on("click", (event) => {
    pickedLat = event.latlng.lat;
    pickedLon = event.latlng.lng;
    marker.setLatLng(event.latlng);
    coordsEl.textContent = `${pickedLat.toFixed(6)}, ${pickedLon.toFixed(6)}`;
  });

  function close() {
    map.remove();
    overlay.remove();
  }

  overlay.querySelector("#picker-cancel").addEventListener("click", close);
  overlay.querySelector("#picker-use").addEventListener("click", () => {
    close();
    onConfirm(pickedLat, pickedLon);
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) close();
  });

  requestAnimationFrame(() => map.invalidateSize());
}
