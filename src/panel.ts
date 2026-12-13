// The app's own window: private mode, size, corner, start at login, updates, stop.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

interface Settings { size: number; corner: string; check_updates: boolean }
interface Found { version: string; notes: string | null; can_install: boolean }

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const priv = el<HTMLInputElement>("private"), login = el<HTMLInputElement>("login"), size = el<HTMLInputElement>("size");
const auto = el<HTMLInputElement>("auto-update"), updateBtn = el<HTMLButtonElement>("update"), updateStatus = el("update-status");
const corners = [...document.querySelectorAll<HTMLInputElement>("input[name=corner]")];
let settings: Settings;

function showPrivate(on: boolean) {
  priv.checked = on;
  el("title").textContent = on ? "She's asleep" : "She's up";
  el("status").textContent = on ? "Your keyboard and mouse are switched off for her." : "Typing along in the corner of your screen.";
}

function showSize() {
  el("size-now").textContent = `${size.value}%`;
  size.setAttribute("aria-valuetext", `${size.value}%`);
}

const save = (changes: Partial<Settings>, keep = true) => {
  settings = { ...settings, ...changes };
  return invoke("set_settings", { new: settings, save: keep });
};

async function checkUpdate() {
  updateStatus.textContent = "Looking for a new version...";
  updateBtn.hidden = true;
  try {
    const found = await invoke<Found | null>("check_update");
    if (!found) { updateStatus.textContent = "You have the latest version."; return; }
    updateStatus.textContent = `Version ${found.version} is out.`;
    updateBtn.textContent = found.can_install ? `Update to ${found.version}` : "Download it";
    updateBtn.hidden = false;
    updateBtn.onclick = async () => {
      if (!found.can_install) { void invoke("open_releases"); return; }
      updateBtn.disabled = true;
      updateBtn.textContent = "Updating... she'll be right back";
      try { await invoke("install_update"); } catch (e) {
        updateStatus.textContent = `Couldn't update: ${e}`;
        updateBtn.disabled = false;
        updateBtn.textContent = `Try again`;
      }
    };
  } catch {
    updateStatus.textContent = "Couldn't check right now. It'll try again later.";
  }
}

async function main() {
  await listen<boolean>("private", (e) => showPrivate(e.payload));
  showPrivate(await invoke<boolean>("is_private"));
  priv.onchange = () => invoke("set_private", { on: priv.checked });

  settings = await invoke<Settings>("settings");
  size.value = String(settings.size);
  showSize();
  size.oninput = () => { showSize(); void save({ size: Number(size.value) }, false); };   // she follows the slider
  size.onchange = () => { showSize(); void save({ size: Number(size.value) }); };        // let go
  for (const c of corners) {
    c.checked = c.value === settings.corner;
    c.onchange = () => save({ corner: c.value });
  }
  auto.checked = settings.check_updates;
  auto.onchange = () => { void save({ check_updates: auto.checked }); if (auto.checked) void checkUpdate(); else { updateBtn.hidden = true; updateStatus.textContent = "Looks on GitHub for a new version"; } };
  if (settings.check_updates) void checkUpdate();

  // null: this desktop doesn't start apps at login by itself.
  const starts = await invoke<boolean | null>("starts_at_login");
  if (starts !== null) {
    login.checked = starts;
    el("login-row").hidden = false;
    login.onchange = async () => { login.checked = await invoke<boolean>("set_starts_at_login", { on: login.checked }); };
  }
  el("stop").onclick = () => invoke("stop");
}
main();
