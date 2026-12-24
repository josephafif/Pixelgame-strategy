// The half-tile grid that towns, fields and roads are laid out on, as the
// chunk painter reads it: what a cell holds, and its details (aux).

export const C = Object.freeze({ FREE: 0, ROAD: 1, BLD: 2, FIELD: 3, PLAZA: 4, YARD: 5, DOCK: 6 });
/** Road classes (aux of road cells). */
export const RD = Object.freeze({ PATH: 1, STREET: 2, MAIN: 3, PAVED: 4, RAIL: 5 });
/** Building states. */
export const ST = Object.freeze({ OK: 0, RUIN: 1, BUILD: 2 });
/** Crops (aux of field cells: 1-7, +8 for upright rows, a patch tag above). */
export const CROP_KEYS = ['wheat', 'barley', 'corn', 'cabbage', 'turnip', 'rice', 'millet'];
/** Cells along the side of one painted chunk (32 tiles). */
export const CHUNK_CELLS = 64;
