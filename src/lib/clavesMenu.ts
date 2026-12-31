// Claves de SWR del menú público (CIERRE 10). UNICO lugar: las usan los hooks y la
// copia inicial que manda el servidor. Si no coinciden, la copia se ignora en
// silencio. El primer elemento es el prefijo que usa invalidateAll (lib/swr).
export const claveMenu = {
  restaurante: (slug: string) => ['restaurante', 'slug', slug],
  cyp: (id: string) => ['categorias-y-platos', id],
  calif: (id: string) => ['calificaciones-aggregate', id],
  platoDia: (id: string, includeInactive = false) => ['plato-del-dia', id, { includeInactive }],
  combos: (id: string, includeInactive = false) => ['combos', id, { includeInactive }],
  promos: (id: string, includeInactive = false) => ['promos', id, { includeInactive }],
  ganador: (id: string, includeInactive = false) => ['plato-ganador', id, { includeInactive }],
  config: (id: string) => ['config-restaurante', id],
  horarios: (id: string) => ['horarios', id],
} as const
