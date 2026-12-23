/**
 * Where items come from when the drop tables don't say: lab research, vendors, quests, Baro,
 * Liches and so on. Every entry was read from the item's own wiki page (checked Dec 2026), not
 * inferred. New items missing here show "Source not listed yet" rather than a guess.
 */

const names = (source: string, list: string) =>
  list.split(",").map((n) => [n.trim().toLowerCase(), source] as const);

const BY_NAME = new Map<string, string>([
  // Clan dojo research
  ...names("Clan research · Energy Lab", "Dera, Flux Rifle, Lanka, Supra, Spectra, Prova, Helios"),
  ...names(
    "Clan research · Bio Lab",
    "Synapse, Torid, Acrid, Embolist, Dual Ichor, Scoliac, Djinn",
  ),
  ...names("Clan research · Chem Lab", "Ignis, Ogris, Twin Krohkur"),
  ...names("Clan research · Tenno Lab", "Dark Split-Sword, Amesha, Elytron, Itzal"),
  // Market, for credits
  ...names(
    "Market · credits",
    "Braton, Mk1-Braton, Mk1-Paris, Mk1-Strun, Mk1-Furis, Mk1-Kunai, Mk1-Bo, Mk1-Furax, Strun, Aklato, Lato, Lex, Sicarus",
  ),
  ...names("Market · blueprint", "Carrier, Dethcube, Diriga, Shade, Wyrm"),
  // Rotating and event rewards
  ...names(
    "Invasion rewards",
    "Dera Vandal, Karak Wraith, Latron Wraith, Snipetron Vandal, Strun Wraith, Twin Vipers Wraith, Sheev",
  ),
  ...names(
    "Baro Ki'Teer",
    "Glaxion Vandal, Gotva Prime, Quanta Vandal, Supra Vandal, Vulkar Wraith, Mara Detron, Viper Wraith, Zylok, Halikar Wraith, Machete Wraith, Prova Vandal, Vastilok, Vericres",
  ),
  ...names("Thermia Fractures event · Baro Ki'Teer", "Opticor Vandal"),
  ...names("Limited-time events", "Basmu, Ceti Lacera"),
  ...names("Not currently obtainable", "Haalvu"),
  ...names(
    "Nightwave offerings",
    "Ceramic Dagger, Dark Dagger, Dark Sword, Jaw Sword, Pangolin Sword, Plasma Sword",
  ),
  ...names("Once Awake quest · Nightwave offerings", "Heat Sword"),
  // Quests
  ...names("The New War quest · Cephalon Simaris", "Nataruk, Rumblejack"),
  ...names("The Teacher quest · Cephalon Simaris", "Thornbak"),
  ...names("The Archwing quest · Cephalon Simaris", "Veritux"),
  ...names("The Sacrifice quest", "Excalibur Umbra, Skiajati"),
  ...names("The Duviri Paradox quest", "Sirocco"),
  ...names("Whispers in the Walls quest", "Grimoire"),
  ...names("Chimera Prologue quest", "Paracesis"),
  ...names("Venus Junction", "Taxon"),
  // Vendors
  ...names("The Hex · Amir", "AX-52"),
  ...names("The Hex · Minerva", "EFV-5 Jupiter, EFV-8 Mars"),
  ...names("Dormizone · Acrithis", "Thalys"),
  ...names("Hunhow · Pontis Tower", "War Prime"),
  ...names("Cetus · The Quills", "Mote Prism"),
  ...names("Cephalon Suda", "Synoid Heliocor"),
  ...names("Heart of Deimos quest · Necraloid", "Voidrig"),
  ...names("K-Drive race · Cambion Drift", "Feverspine"),
  ...names("Founders packs · no longer available", "Excalibur Prime, Lato Prime, Skana Prime"),
  // Weapons that arrive with something else
  ...names("Comes with any Necramech", "Mausolon"),
  ...names("Comes with Hec Hound", "Akaten"),
  ...names("Comes with Dorma Hound", "Batoten"),
  ...names("Comes with Bhaira Hound", "Lacerten"),
  ...names("Comes with Taxon", "Artax"),
  ...names("Comes with Shade", "Burst Laser"),
  ...names("Comes with Shade Prime", "Burst Laser Prime"),
  ...names("Comes with Prisma Shade", "Prisma Burst Laser"),
  ...names("Comes with Helios", "Deconstructor"),
  ...names("Comes with Helios Prime", "Deconstructor Prime"),
  ...names("Comes with Dethcube", "Deth Machine Rifle"),
  ...names("Comes with Dethcube Prime", "Deth Machine Rifle Prime"),
  ...names("Comes with Wyrm", "Laser Rifle"),
  ...names("Comes with Wyrm Prime", "Prime Laser Rifle"),
  ...names("Comes with Oxylus", "Multron"),
  ...names("Comes with Djinn", "Stinger"),
  ...names("Comes with Carrier", "Sweeper"),
  ...names("Comes with Carrier Prime", "Sweeper Prime"),
  ...names("Comes with Nautilus", "Verglas"),
  ...names("Comes with Nautilus Prime", "Verglas Prime"),
  ...names("Comes with Diriga", "Vulklok"),
  // Tenet melee are bought; other Tenet weapons come from Sisters (see BY_FAMILY)
  ...names(
    "Ergo Glast · Corrupted Holokeys",
    "Tenet Agendus, Tenet Exec, Tenet Grigori, Tenet Livia, Tenet Ferrox",
  ),
]);

/** Weapon families that all share one source, so new members are right from day one. */
const BY_FAMILY: [RegExp, string][] = [
  [/^kuva /i, "Kuva Lich"],
  [/^tenet /i, "Sister of Parvos"],
  [/^(dual )?coda /i, "Eleanor · Live Heartcells"],
  [/^rakta /i, "Red Veil"],
  [/^sancti /i, "New Loka"],
  [/^secura /i, "The Perrin Sequence"],
  [/^synoid /i, "Cephalon Suda"],
  [/^telos /i, "Arbiters of Hexis"],
  [/^vaykor /i, "Steel Meridian"],
  [/^prisma /i, "Baro Ki'Teer"],
  [/^dex /i, "Warframe anniversary"],
];

const BY_TYPE: Record<string, string> = {
  Kubrow: "Incubator · Kubrow egg",
  Kavat: "Incubator · Kavat genetic code",
  Moa: "Fortuna · Legs",
  Hound: "Sister of Parvos",
  Predasite: "Necralisk · Son",
  Vulpaphyla: "Necralisk · Son",
  Charger: "Incubator · Helminth Cyst",
};

export function knownSource(name: string, type = ""): string | undefined {
  return (
    BY_NAME.get(name.toLowerCase()) ??
    BY_FAMILY.find(([family]) => family.test(name))?.[1] ??
    BY_TYPE[type]
  );
}

/** Sources that exist alongside, or instead of, drops and that no feed lists. */
const VYATHAN = "Vyathan, Manifold 90-BF";
const vyathan = (parts: string[]) => [
  { part: "Blueprint", location: `${VYATHAN} · 15,000 standing` },
  ...parts.map((part) => ({ part, location: `${VYATHAN} · 5,000 standing` })),
];

export const EXTRA_SOURCES: Record<string, { part: string; location: string }[]> = {
  "Rain & Shine": vyathan(["Left Gauntlet", "Right Gauntlet"]),
  Dabormu: vyathan(["Blade", "Handle"]),
  Vondar: vyathan(["Barrel", "Receiver", "Stock"]),
  Brysko: [
    { part: "Blueprint", location: "Tau quest" },
    { part: "Neuroptics", location: "Lastbloom Lounge bounties, Fornax" },
    { part: "Systems", location: "Manifold 90-BF bounties, Fornax" },
    { part: "Chassis", location: "Elder Rustgarden bounties, Fornax" },
  ],
};

/** Clearer or more usual headline than the best-odds row gives, per the wiki. */
const HEADLINES = new Map<string, string>([
  ...names("Stalker", "Dread, Despair, Hate"),
  ...names("Spy missions", "Ivara"),
  ...names("Isleweaver, Duviri", "Oraxia, Scyotid, Spinnerex"),
  ...names("The Perita Rebellion", "Sagek Prime, Galariak Prime"),
]);

export function headlineFor(name: string) {
  return HEADLINES.get(name.toLowerCase());
}
