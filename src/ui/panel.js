export function mountPanel(root, state, handlers) {
  function render() {
    root.innerHTML = `
      <h1>Austria_3D_Poly</h1>
      <div class="row">
        <button data-cam="orbit">Orbit</button>
        <button data-cam="iso">Isometric</button>
        <button data-cam="top">Top</button>
      </div>
      <h2>Terrain</h2>
      <p class="site">${state.lat.toFixed(6)} °N, ${state.lon.toFixed(6)} °E</p>
      <button id="pick">Pick location</button>
      <label>Extent <select id="sizeM">
        <option value="500"${state.sizeM === 500 ? " selected" : ""}>500×500</option>
        <option value="1000"${state.sizeM === 1000 ? " selected" : ""}>1000×1000</option>
        <option value="1500"${state.sizeM === 1500 ? " selected" : ""}>1500×1500</option>
        <option value="2000"${state.sizeM === 2000 ? " selected" : ""}>2000×2000</option>
      </select></label>
      <label>Resolution m <input id="cellM" type="number" min="1" max="10" step="1" value="${state.cellM}" /></label>
      <label>Steepness ° <input id="slopeDeg" type="number" min="0" max="90" step="1" value="${state.slopeDeg}" /></label>
      <label>Trees <input id="showTrees" type="checkbox" ${state.showTrees ? "checked" : ""} /></label>
      <label>Buildings <input id="showBuildings" type="checkbox" ${state.showBuildings ? "checked" : ""} /></label>
      <button id="reload">Load terrain</button>
      <p class="hint">Left-drag orbits, right-drag pans, wheel zooms.</p>
    `;

    root.querySelectorAll("button[data-cam]").forEach((btn) => {
      btn.addEventListener("click", () => handlers.onCamera(btn.dataset.cam));
    });
    root.querySelector("#pick").addEventListener("click", () => handlers.onPick());
    root.querySelector("#reload").addEventListener("click", () => {
      handlers.onReload({
        sizeM: Number(root.querySelector("#sizeM").value),
        cellM: Number(root.querySelector("#cellM").value),
      });
    });
    root.querySelector("#slopeDeg").addEventListener("input", () => {
      handlers.onSlope(Number(root.querySelector("#slopeDeg").value));
    });
    root.querySelector("#showTrees").addEventListener("change", () => {
      handlers.onShowTrees(root.querySelector("#showTrees").checked);
    });
    root.querySelector("#showBuildings").addEventListener("change", () => {
      handlers.onShowBuildings(root.querySelector("#showBuildings").checked);
    });
  }

  render();
  return { refresh: render };
}
