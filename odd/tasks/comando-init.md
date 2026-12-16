---
ramas: ["feat/init-command*", "feat/init-*"]
---

# Comando `tablero-notion init`

**Objetivo:** crear las bases de Notion (y los archivos del repositorio) que necesita el sync, en vez de armar 11 columnas a mano.
**Rama:** feat/init-command (desde main 2ad946e). **Estrategia de entrega:** stacked-to-main (la que el usuario eligió en features anteriores; pronóstico ~750 líneas). **Tests:** `npm test` (jest) y `npm run typecheck`.

## Specs

- **S1 — Base de Features.** `tablero-notion init --parent <URL o ID de una página de Notion>` crea la base de Features como hija de esa página, con todas las propiedades del esquema de Features (incluida la opcional `Contribuyentes` / `Contributors`) nombradas en el idioma del tablero, y las cuatro opciones de estado. El token sale de `NOTION_TOKEN` (entorno o `.env`). La API de Notion solo acepta una página como padre de una base creada por API (developers.notion.com/reference/create-database).
- **S2 — Base de Tareas (supuesto).** `--with-tasks` crea además la base de Tareas, con la relación `Feature` apuntando al data source de Features recién creado. Sin la bandera, solo se crea Features.
- **S3 — Validación.** Después de crear cada base, `init` relee su esquema y lo valida con el mismo validador que usa el sync; imprime el ID de cada base.
- **S4 — Archivos del repositorio.** `init` escribe `.github/workflows/tablero-notion.yml` (el workflow del sync con la GitHub Action `@v2`) y un documento de feature de ejemplo en la carpeta de features (`TABLERO_CARPETA`). Nunca pisa un archivo existente: lo informa como salteado.
- **S5 — Próximos pasos.** `init` imprime las variables (`.env`) y los secrets del repositorio a configurar con los IDs creados.
- **S6 — Errores.** Salen con código 1 y un mensaje claro, antes de llamar a Notion cuando se puede: falta `--parent`, un padre que no es un ID ni una URL de página de Notion, falta `NOTION_TOKEN`, `BOARD_LANGUAGE` inválido, opciones de `init` desconocidas.
- **S7 — Idioma y documentación (supuesto).** Los mensajes de `init` siguen `BOARD_LANGUAGE` (`es` por defecto, o `en`). La ayuda en español y en inglés, los README y el CHANGELOG documentan `init`.
- **S8 — Sin regresiones.** Los comandos existentes conservan su comportamiento: el sync, `--dry-run`, `--ayuda`, `-h`, `--help`, `--version` y el mensaje de opción desconocida.

## Tareas

- [x] **T1 — Cuerpo de creación de la base**: función pura que arma el cuerpo de `POST /v1/databases` a partir del esquema de una entidad y un idioma (tipos de propiedad, opciones de estado, relación de Tareas). Specs S1, S2. Ruta: inline. Commit: 4c22656.
- [x] **T2 — Adaptador de Notion**: `crearBase` en el puerto y en el adaptador HTTP (escritura no idempotente, sin reintento salvo 429), que devuelve el ID de la base y el de su data source. Specs S1-S3. Ruta: inline. Commit: 39e84d6.
- [x] **T3 — Orquestación de init**: crear Features (y Tareas), validar los esquemas creados, escribir el workflow y el documento de ejemplo sin pisar nada, imprimir los próximos pasos; errores según S6. Specs S3-S6. Ruta: inline. Commit: 716694b.
- [x] **T4 — CLI y documentación**: subcomando `init`, ayuda en español e inglés, README.md, README.en.md, CHANGELOG. Specs S6-S8. Ruta: inline. Commit: 1623381.
- [ ] **QA1 — Corrida real**: `init --with-tasks` contra una página de prueba en el Notion del usuario; después `--dry-run` y un sync real contra las bases creadas. Specs S1-S5.

## Log

- L1 (2026-12-16) Pedido del usuario, textual: "arranca", en respuesta a esta propuesta, textual: "**Comando `init`** (lo que más fricción saca). Hoy cada usuario arma a mano 11 columnas con nombre y tipo exactos. `tablero-notion init` crearía la base de Notion, el workflow y un documento de ejemplo. Es la feature más grande: primero hay que confirmar en la documentación de Notion cómo se crea una base por API."
- L2 (2026-12-16) API de Notion (versión 2025-09-03, la del adaptador): `POST /v1/databases` con `parent: {type: "page_id", page_id}`, `title` e `initial_data_source.properties` crea la base, su primer data source y su primera vista en una llamada. La documentación se contradice sobre un padre `workspace`; una página dice que el padre tiene que ser una página, así que `--parent` es obligatorio. Una relación usa `{data_source_id, type: "single_property", single_property: {}}`.
- L3 (2026-12-16) Reutilización: `esquemaEsperadoEntidad` (src/core/schema.ts) ya da nombre y tipo por idioma para `ESQUEMA_FEATURE` y `ESQUEMA_TAREA`; la validación es `validarEsquemaEntidad`; IDs y URLs pasan por `normalizarIdBaseNotion` (src/core/id-notion.ts). Ruta inline en todas las tareas: son secuenciales (cada una depende de la anterior), sin motivo de escritor delegado.
- L4 (2026-12-16) T1-T4 hechas inline, con RED observado antes de cada implementación. Commits: T1 4c22656, T2 39e84d6, T3 716694b, T4 1623381, más 31a5d3e (`isolatedModules` y `rootDir` en tsconfig.json: ts-jest avisaba TS151002 con `node16`; `dist/` idéntico byte a byte). Suite completa: 498 tests en verde. Chequeo diferencial contra main (2ad946e) de `--foo`, `--version`, `--dry-run --foo` y `--with-tasks`: salida y código de salida idénticos.
- L5 (2026-12-16) Tropiezo corregido: la primera versión de 31a5d3e se commiteó con la suite en "0 tests" (TypeScript 6 exigía `rootDir` con `isolatedModules`, TS5011, y ningún archivo de test compilaba). Se detectó en la verificación siguiente y se enmendó antes de cualquier push. Regla: mirar la cantidad de tests, no solo que la corrida termine.
- L6 (2026-12-16) Entrega stacked-to-main, ~1180 líneas en total: PR1 = 4c22656 + 39e84d6 + 31a5d3e (cuerpo, adaptador, tsconfig; ~305), PR2 = 716694b (orquestación con sus tests; ~610, una sola conducta, no se parte), PR3 = 1623381 (CLI y docs; ~290). Risk: item 3 (el parser de argumentos compartido con el sync y `--dry-run`). gentle-ai assess: high (process_boundary en cli.ts), review due.
- L7 (2026-12-16) Verificador independiente: S1-S8 PASS, sin bloqueos, 498 tests. Se corrigieron 4 advisories: (1) si una base ya se creó y algo falla después, init dice cómo no duplicarla; (2) un error al leer el esquema nombra la base; (3) una falla al escribir un archivo sale con 1 pero igual imprime los próximos pasos; (4) en inglés el ejemplo se llama example-feature.md, y la ayuda en español dice que los mensajes siguen BOARD_LANGUAGE. Quedan como advisories: el banner de dotenv (ya estaba en main), `--parent` con URL de base o repetido, y la versión fija 2025-09-03 de la API de Notion. 503 tests en verde.
- L8 (2026-12-16) Revisión de gentle-ai (legibilidad y confiabilidad) aprobada y reconocida (lineage review-cdef3680d4b572aa, autoridad quemada). Las dos lentes marcaron lo mismo: `crearBase` podía fallar después de crear la base (lectura del data source dentro del adaptador) y `init` no avisaba del duplicado. Corregido: el adaptador hace una sola llamada y `init` lee el data source dentro del tramo "la base ya existe". Descartada R3-cli-init-env-dependent: `correr` ya limpia NOTION_*, TABLERO_* y BOARD_LANGUAGE y corre en un directorio vacío. Quedan como sugerencias: helper de esquema duplicado en dos tests, `select` atado al estado, y normalizar la página con el normalizador de bases. 505 tests en verde.
