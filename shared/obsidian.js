// Opintokansio toimii sellaisenaan Obsidian-holvin juurena.
import { escapeHtml } from "./ui.js";

// Ei muuta tallennuspaikkaa. Vanhankin asennuksen todellinen opintokansio haetaan kahvan kautta.
export async function prepareObsidian(folder, settings) {
  if (settings.storage !== "folder") throw new Error("Obsidianin käyttöönotto tarvitsee oman opintokansion.");
  // Vanhaa toimivaa kytkentää ei muuteta sisäkkäiseksi holviksi tai tiedostosiirroksi.
  if (settings.obsidian?.vault && (settings.obsidian.prefix || settings.obsidian.path)) {
    return { ...settings.obsidian, enabled: true };
  }
  const root = await folder.getStudyRoot();
  await folder.makeVault(root);
  return { ...settings.obsidian, enabled: true, vault: root.name, prefix: "", path: "" };
}

export const OBSIDIAN_DOWNLOAD = "https://obsidian.md/download";

// extra: valinnainen lisäpainike samalle riville (esim. Avaa Opinnot Obsidianissa)
export function obsidianInstructions(name, extra = "") {
  return `<div class="obs-instructions">
    <ol>
      <li>Asenna Obsidian, jos sitä ei vielä ole: <a href="${OBSIDIAN_DOWNLOAD}" target="_blank" rel="noopener">obsidian.md/download</a>.</li>
      <li>Paina <strong>Avaa Obsidianin kansiovalinta</strong>, valitse <strong>Open folder as vault</strong> ja avaa kansio <strong class="obs-folder-name">${escapeHtml(name)}</strong>.</li>
    </ol>
    <div class="actions"><a class="btn2 primary" href="obsidian://choose-vault">Avaa Obsidianin kansiovalinta</a>${extra}</div>
    <details><summary>Jos tiedostot eivät näy Obsidianissa</summary>
      <p>Sulje holvi ja avaa se uudelleen, tai valitse Obsidianissa Ctrl+P → <strong>Reload app without saving</strong>. Jos PowerPointit tai Excelit puuttuvat: <strong>Files and links → Detect all file extensions</strong>.</p>
    </details>
  </div>`;
}
