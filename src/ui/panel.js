export function mountPanel(root, state, handlers) {
  let sceneryVisible = false;

  function render() {
    root.innerHTML = `
      <h1>Austria_3D_Poly</h1>
      <h2>Terrain</h2>
      <p class="site">${state.lat.toFixed(6)} °N, ${state.lon.toFixed(6)} °E</p>
      <button id="pick">Pick location</button>
      <label>Extent <select id="sizeM">
        <option value="500"${state.sizeM === 500 ? " selected" : ""}>500×500</option>
        <option value="1000"${state.sizeM === 1000 ? " selected" : ""}>1000×1000</option>
        <option value="1500"${state.sizeM === 1500 ? " selected" : ""}>1500×1500</option>
        <option value="2000"${state.sizeM === 2000 ? " selected" : ""}>2000×2000</option>
      </select></label>
      <button id="reload">Load terrain</button>
      <div id="scenery"${sceneryVisible ? "" : " hidden"}>
        <h2>Scenery</h2>
        <label>Rockface Steepness ° <input id="slopeDeg" type="number" min="0" max="90" step="1" value="${state.slopeDeg}" /></label>
        <label>Trees <input id="showTrees" type="checkbox" ${state.showTrees ? "checked" : ""} /></label>
        <label>Buildings <input id="showBuildings" type="checkbox" ${state.showBuildings ? "checked" : ""} /></label>
        <label>Fog <input id="showFog" type="checkbox" ${state.showFog ? "checked" : ""} /></label>
        <h2>Sun</h2>
        <label>Time <select id="sunTime">
          <option value="morning"${state.sunTime === "morning" ? " selected" : ""}>Morning (E)</option>
          <option value="midday"${state.sunTime === "midday" ? " selected" : ""}>Midday (S)</option>
          <option value="evening"${state.sunTime === "evening" ? " selected" : ""}>Evening (W)</option>
        </select></label>
        <h2>View</h2>
        <div class="row">
          <button data-cam="top">Top</button>
          <button data-cam="north">N</button>
        </div>
      </div>
      <button id="exportGlb">Export GLB</button>
      <p class="hint">Left-drag orbits, right-drag pans, wheel zooms.</p>
    `;

    root.querySelectorAll("button[data-cam]").forEach((btn) => {
      btn.addEventListener("click", () => handlers.onCamera(btn.dataset.cam));
    });
    root.querySelector("#pick").addEventListener("click", () => handlers.onPick());
    root.querySelector("#reload").addEventListener("click", () => {
      handlers.onReload({
        sizeM: Number(root.querySelector("#sizeM").value),
      });
    });
    root.querySelector("#exportGlb").addEventListener("click", () => {
      handlers.onExport();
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
    root.querySelector("#showFog").addEventListener("change", () => {
      handlers.onShowFog(root.querySelector("#showFog").checked);
    });
    root.querySelector("#sunTime").addEventListener("change", () => {
      handlers.onSun(root.querySelector("#sunTime").value);
    });
  }

  render();
  return {
    refresh: render,
    setSceneryVisible(on) {
      sceneryVisible = on;
      render();
    },
  };
}
