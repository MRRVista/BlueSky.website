// Which properties and accounts count in a roll-up. One choice shared by every page that has the checkboxes (Income, Cash Flow).
// Ids: "portfolio" is the Schwab account …965, a building is its property id, any other account is "acct:<Plaid account id>".
// Only differences from a page's defaults are kept, for this browser session, so a new visit opens on the defaults.
(function () {
  const KEY = "bs-include";
  let picks = (() => { try { return JSON.parse(sessionStorage.getItem(KEY) || "{}") || {}; } catch { return {}; } })();
  const keep = () => { try { sessionStorage.setItem(KEY, JSON.stringify(picks)); } catch {} };
  document.head.append(Object.assign(document.createElement("style"), { textContent: `
.dash label.inc-box { display: inline-flex; align-items: center; gap: 0.5rem; margin: 0; font-size: inherit; font-weight: 500; letter-spacing: normal; text-transform: none; color: #0c1c36; cursor: pointer; }
.dash label.inc-box.off { color: #6a7a94; font-weight: 400; }
.dash label.inc-box.none { cursor: not-allowed; }
.dash .inc-box input[type="checkbox"] { -webkit-appearance: checkbox; appearance: auto; width: 1rem; height: 1rem; padding: 0; margin: 0; background: #fff; border: 0; accent-color: #c9a262; color-scheme: light; flex: none; }
.dgrid tr.inc-off td { color: #8a97ad; }
` }));
  const isOn = (id, onByDefault) => (id in picks ? picks[id] : !!onByDefault);
  function set(id, on, onByDefault) { if (!!on === !!onByDefault) delete picks[id]; else picks[id] = !!on; keep(); }
  // A labeled checkbox for one property or account. `why` turns it off and says what's missing.
  function box(id, name, onByDefault, onChange, why) {
    const i = document.createElement("input"), l = document.createElement("label"), on = !why && isOn(id, onByDefault);
    i.type = "checkbox"; i.checked = on; i.disabled = !!why;
    l.className = `inc-box${on ? "" : " off"}${why ? " none" : ""}`; if (why) l.title = why;
    i.addEventListener("change", () => { set(id, i.checked, onByDefault); l.classList.toggle("off", !i.checked); if (onChange) onChange(i.checked); });
    l.append(i, document.createTextNode(name));
    return l;
  }
  window.BSInclude = { isOn, set, box, changed: () => Object.keys(picks).length > 0, reset() { picks = {}; keep(); } };
})();
