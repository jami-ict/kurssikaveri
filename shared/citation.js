// Henkilötekijä syötetään muodossa Sukunimi, Etunimet. Yhteisön nimi säilyy kokonaisena.
export function citationParts(source, location = "") {
  const people = source.authors.map(name => {
    const comma = name.indexOf(",");
    if (comma < 0) return { full: name, short: name };
    const short = name.slice(0, comma).trim();
    const initials = name.slice(comma + 1).trim().split(/\s+/).filter(Boolean)
      .map(word => word.split("-").map(part => part.charAt(0).toUpperCase() + ".").join("-")).join(" ");
    return { full: short + ", " + initials, short };
  });
  const join = names => names.length > 1 ? names.slice(0,-1).join(", ") + " & " + names.at(-1) : names[0] || "";
  const full = people.length > 20 ? people.slice(0,19).map(p=>p.full).join(", ") + ", ... " + people.at(-1).full : join(people.map(p=>p.full));
  const short = people.length > 2 ? people[0].short + " ym." : join(people.map(p=>p.short));
  const finnishDay = value => value.split("-").reverse().map(Number).join(".");
  const year = source.date.slice(0,4) || "n.d.";
  const date = source.type === "report" || source.date.length !== 10 ? year : finnishDay(source.date);
  const title = source.title.trim();
  const publisher = source.publisher && !source.authors.some(name=>name.toLowerCase() === source.publisher.toLowerCase()) ? source.publisher + ". " : "";
  const retrieved = source.changing || !source.date ? "Haettu " + finnishDay(source.accessed) + " osoitteesta " : "";
  const heading = full || title;
  const entry = heading + (/[.!?]$/.test(heading) ? " (" : ". (") + date + "). " + (full ? title + (/[.!?]$/.test(title) ? " " : ". ") : "") + publisher + retrieved + source.url;
  // SAMKin ohje 1.2: sivut "s. 23–25"; muu kohta "luku 2", "taulukko 12" tai "kohta Väliotsikko".
  const point = /^\d+(?:\s*[-–]\s*\d+)?$/.test(location) ? "s. " + location
    : !location || /^(s\.|luku|kohta|taulukko|kuva|kuvio|liite)\s/i.test(location) || /^\d+:\d/.test(location) ? location : "kohta " + location;
  return { entry, inline: "(" + [short || title, year, point].filter(Boolean).join(", ") + ")" };
}

// Päätös voimassa olevasta oikotiestä tehdään popupia avattaessa. Kopioitu viite (citationCopiedId) ei enää näy;
// uusi lähdeviitteellinen tallennus vaihtaa recentCitationId:n, jolloin kortti näkyy taas.
export function recentCitation(data, openedAt) {
  if (!data.recentCitationId || data.citationCopiedId === data.recentCitationId) return null;
  const item = data.savedTexts.find(t => t.id === data.recentCitationId);
  if (!item || openedAt - item.saved >= 300000 || !data.publications?.[item.publicationId]) return null;
  return item;
}
