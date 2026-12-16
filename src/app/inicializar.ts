/**
 * Orquestación del comando `init`: crea en Notion la base de Features (y,
 * con `--with-tasks`, la de Tareas) con el esquema exacto que valida el sync,
 * relee y valida cada esquema creado, escribe en el repositorio el workflow
 * y un documento de ejemplo sin pisar nada, e imprime los próximos pasos.
 *
 * Los mensajes siguen `BOARD_LANGUAGE`. Toda la E/S llega inyectada (ver
 * `DependenciasInicializar`), como en `sincronizar`.
 */
import { AJUSTES_POR_DEFECTO, type AjustesProyecto } from '../core/ajustes';
import { construirCuerpoCrearBase } from '../core/creacion-base';
import { ESQUEMA_FEATURE } from '../core/entities/feature';
import { ESQUEMA_TAREA } from '../core/entities/tarea';
import type { EsquemaEntidad } from '../core/entities/tipos';
import { type Idioma, resolverIdiomaTablero } from '../core/i18n';
import { normalizarIdPaginaNotion } from '../core/id-notion';
import { validarEsquemaEntidad } from '../core/schema';
import type { Estado, PropiedadInvalida } from '../core/types';
import type { ArchivosRepositorio } from '../ports/archivos';
import type { ClienteNotion } from '../ports/notion';

export interface OpcionesInicializar {
    /** ID o URL de la página de Notion que va a contener las bases. */
    paginaPadre: string;
    /** `--with-tasks`: crear también la base de Tareas. */
    conTareas: boolean;
}

export interface DependenciasInicializar {
    /** `NOTION_TOKEN` (entorno o `.env`), o `null` si falta. Carga el `.env`,
     *  así que se llama antes de leer `BOARD_LANGUAGE`. */
    cargarToken(): string | null;
    leerBoardLanguage(): string | undefined;
    crearClienteNotion(token: string): ClienteNotion;
    ajustes: AjustesProyecto;
    archivos: ArchivosRepositorio;
    log(linea: string): void;
    error(linea: string): void;
}

export const RUTA_WORKFLOW = '.github/workflows/tablero-notion.yml';

// ---------------------------------------------------------------------------
// Textos
// ---------------------------------------------------------------------------

interface TextosInit {
    tituloFeatures: string;
    tituloTareas: string;
    faltaToken: string;
    padreInvalido(valor: string): string;
    creando(titulo: string): string;
    creada(titulo: string, id: string): string;
    errorNotion(titulo: string, detalle: string): string;
    pistaCompartir: string;
    esquemaInvalido(titulo: string, columnas: string): string;
    errorLectura(titulo: string, detalle: string): string;
    yaCreada(titulo: string, id: string): string;
    errorEscritura(ruta: string, detalle: string): string;
    nombreEjemplo: string;
    archivoCreado(ruta: string): string;
    archivoExistente(ruta: string): string;
    proximosPasos: string;
    pasoEnv: string;
    pasoDryRun: string;
    pasoSecrets: string;
    ejemplo: string;
}

const TEXTOS: Readonly<Record<Idioma, TextosInit>> = {
    es: {
        tituloFeatures: 'Tablero de features',
        tituloTareas: 'Tareas',
        faltaToken: 'Falta NOTION_TOKEN (en el entorno o en el .env): init lo necesita para crear las bases.',
        padreInvalido: (valor) =>
            `--parent no es el ID ni la URL de una página de Notion: "${valor}". ` +
            'Copiá la URL de la página desde el navegador (termina en 32 caracteres hexadecimales).',
        creando: (titulo) => `Creando la base "${titulo}"...`,
        creada: (titulo, id) => `Base "${titulo}" creada: ${id}`,
        errorNotion: (titulo, detalle) => `No se pudo crear la base "${titulo}": ${detalle}`,
        pistaCompartir:
            'Comprobá que la página padre esté compartida con la integración (menú ••• de la página → Conexiones) ' +
            'y que la integración tenga permiso para insertar contenido.',
        esquemaInvalido: (titulo, columnas) =>
            `La base "${titulo}" se creó, pero su esquema no coincide con el que espera el sync: ${columnas}`,
        errorLectura: (titulo, detalle) => `No se pudo leer el esquema de la base "${titulo}": ${detalle}`,
        yaCreada: (titulo, id) =>
            `La base "${titulo}" ya quedó creada (${id}): borrala en Notion antes de volver a correr init, para no duplicarla.`,
        errorEscritura: (ruta, detalle) => `No se pudo escribir ${ruta}: ${detalle}`,
        nombreEjemplo: 'ejemplo-feature.md',
        archivoCreado: (ruta) => `Creado: ${ruta}`,
        archivoExistente: (ruta) => `Ya existe ${ruta}: no se modifica.`,
        proximosPasos: 'Próximos pasos:',
        pasoEnv: '1. Agregá al .env:',
        pasoDryRun: '2. Probá la sincronización sin escribir en Notion: npx tablero-notion --dry-run',
        pasoSecrets: '3. Para la GitHub Action, cargá los secrets del repositorio:',
        ejemplo: `---
ramas: ["feat/ejemplo*"]
---

# Feature de ejemplo

## Tareas

- [x] **T1 — Crear el tablero**: correr \`tablero-notion init\`.
- [ ] **T2 — Primera sincronización**: correr \`tablero-notion --dry-run\` y después el sync real.
- [ ] **QA1 — Revisar el tablero**: confirmar que esta feature aparece en Notion.
`,
    },
    en: {
        tituloFeatures: 'Feature board',
        tituloTareas: 'Tasks',
        faltaToken: 'NOTION_TOKEN is missing (in the environment or in .env): init needs it to create the databases.',
        padreInvalido: (valor) =>
            `--parent is not the ID or URL of a Notion page: "${valor}". ` +
            'Copy the page URL from the browser (it ends in 32 hexadecimal characters).',
        creando: (titulo) => `Creating the database "${titulo}"...`,
        creada: (titulo, id) => `Database "${titulo}" created: ${id}`,
        errorNotion: (titulo, detalle) => `Could not create the database "${titulo}": ${detalle}`,
        pistaCompartir:
            'Check that the parent page is shared with the integration (the page ••• menu → Connections) ' +
            'and that the integration can insert content.',
        esquemaInvalido: (titulo, columnas) =>
            `The database "${titulo}" was created, but its schema does not match what the sync expects: ${columnas}`,
        errorLectura: (titulo, detalle) => `Could not read the schema of the database "${titulo}": ${detalle}`,
        yaCreada: (titulo, id) =>
            `The database "${titulo}" was already created (${id}): delete it in Notion before running init again, so it is not duplicated.`,
        errorEscritura: (ruta, detalle) => `Could not write ${ruta}: ${detalle}`,
        nombreEjemplo: 'example-feature.md',
        archivoCreado: (ruta) => `Created: ${ruta}`,
        archivoExistente: (ruta) => `${ruta} already exists: left unchanged.`,
        proximosPasos: 'Next steps:',
        pasoEnv: '1. Add to .env:',
        pasoDryRun: '2. Try the sync without writing to Notion: npx tablero-notion --dry-run',
        pasoSecrets: '3. For the GitHub Action, set the repository secrets:',
        ejemplo: `---
branches: ["feat/example*"]
---

# Example feature

## Tasks

- [x] **T1 — Create the board**: run \`tablero-notion init\`.
- [ ] **T2 — First sync**: run \`tablero-notion --dry-run\`, then the real sync.
- [ ] **QA1 — Check the board**: confirm that this feature shows up in Notion.
`,
    },
};

// ---------------------------------------------------------------------------
// Archivos
// ---------------------------------------------------------------------------

function contenidoWorkflow(ajustes: AjustesProyecto, idioma: Idioma, conTareas: boolean): string {
    const entradas = [
        '          notion-token: ${{ secrets.NOTION_TOKEN }}',
        '          notion-database-id: ${{ secrets.NOTION_TABLERO_DB_ID }}',
    ];
    if (conTareas) entradas.push('          notion-tasks-database-id: ${{ secrets.NOTION_TAREAS_DB_ID }}');
    entradas.push(`          board-language: ${idioma}`);
    if (ajustes.carpetaFeatures !== AJUSTES_POR_DEFECTO.carpetaFeatures) {
        entradas.push(`          features-folder: ${ajustes.carpetaFeatures}`);
    }
    if (ajustes.carpetaTareas !== AJUSTES_POR_DEFECTO.carpetaTareas) {
        entradas.push(`          tasks-folder: ${ajustes.carpetaTareas}`);
    }
    return `# Syncs the ODD documents of this repository to the Notion board.
# Created by "tablero-notion init".
name: Notion board

on:
  push:
    # Any branch: a branch's progress shows up before the merge.
    branches: ['**', '!dependabot/**']
    paths: ['${ajustes.carpetaFeatures}/**', '${ajustes.carpetaTareas}/**']
  schedule:
    - cron: '0 11 * * *' # daily: "days inactive" changes over time
  workflow_dispatch:

permissions:
  contents: read
  pull-requests: read

jobs:
  sync:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          ref: \${{ github.event.repository.default_branch || github.ref }}
          fetch-depth: 0 # required: branch dates, anchors and contributors need the full history
          persist-credentials: false
      - uses: AlexMendizabal/Tablero-Automatico-Notion@v2
        with:
${entradas.join('\n')}
`;
}

const mensajeDe = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Escribe el archivo si no existe. `false` si la escritura falló (ya
 *  informado). */
function escribirSiNoExiste(
    dependencias: DependenciasInicializar,
    textos: TextosInit,
    ruta: string,
    contenido: string,
): boolean {
    try {
        if (dependencias.archivos.existe(ruta)) {
            dependencias.log(textos.archivoExistente(ruta));
            return true;
        }
        dependencias.archivos.escribir(ruta, contenido);
    } catch (error) {
        dependencias.error(textos.errorEscritura(ruta, mensajeDe(error)));
        return false;
    }
    dependencias.log(textos.archivoCreado(ruta));
    return true;
}

// ---------------------------------------------------------------------------
// Orquestación
// ---------------------------------------------------------------------------

function describirProblemas(problemas: PropiedadInvalida[]): string {
    return problemas
        .map((p) => (p.tipoActual ? `"${p.nombre}" (${p.motivo}: ${p.tipoActual})` : `"${p.nombre}" (${p.motivo})`))
        .join(', ');
}

/** Crea una base y valida el esquema que Notion devuelve. `null` si falló
 *  (ya informado; si la base llegó a crearse, también cómo no duplicarla). */
async function crearYValidar<C extends string>(
    cliente: ClienteNotion,
    dependencias: DependenciasInicializar,
    textos: TextosInit,
    entidad: { esquema: EsquemaEntidad<C, Estado>; titulo: string; idioma: Idioma; paginaPadreId: string },
    relacion?: { clave: C; dataSourceId: string },
): Promise<{ databaseId: string; dataSourceId: string } | null> {
    const { esquema, titulo, idioma, paginaPadreId } = entidad;
    dependencias.log(textos.creando(titulo));
    let creada: { databaseId: string; dataSourceId: string | undefined };
    try {
        creada = await cliente.crearBase(
            construirCuerpoCrearBase(esquema, idioma, {
                paginaPadreId,
                titulo,
                destinoRelacion: relacion?.dataSourceId,
            }),
        );
    } catch (error) {
        dependencias.error(textos.errorNotion(titulo, mensajeDe(error)));
        dependencias.error(textos.pistaCompartir);
        return null;
    }
    dependencias.log(textos.creada(titulo, creada.databaseId));

    const destinos: Partial<Record<C, string>> = {};
    if (relacion) destinos[relacion.clave] = relacion.dataSourceId;
    // Desde acá la base ya existe: toda falla avisa cómo no duplicarla.
    let dataSourceId: string;
    let problemas: PropiedadInvalida[];
    try {
        dataSourceId = creada.dataSourceId ?? (await cliente.obtenerDataSourceId(creada.databaseId));
        problemas = validarEsquemaEntidad(esquema, await cliente.obtenerEsquema(dataSourceId), idioma, destinos);
    } catch (error) {
        dependencias.error(textos.errorLectura(titulo, mensajeDe(error)));
        dependencias.error(textos.yaCreada(titulo, creada.databaseId));
        return null;
    }
    if (problemas.length > 0) {
        dependencias.error(textos.esquemaInvalido(titulo, describirProblemas(problemas)));
        dependencias.error(textos.yaCreada(titulo, creada.databaseId));
        return null;
    }
    return { databaseId: creada.databaseId, dataSourceId };
}

/** Corre `init`. Devuelve el código de salida: 0 si se crearon y validaron
 *  todas las bases pedidas y se escribieron los archivos, 1 si no. Con las
 *  bases creadas, los próximos pasos se imprimen aunque falle un archivo. */
export async function inicializar(opciones: OpcionesInicializar, dependencias: DependenciasInicializar): Promise<number> {
    // Errores de configuración: antes de cualquier llamada a Notion. El
    // token primero, porque carga el .env de donde puede salir el idioma.
    const token = dependencias.cargarToken();
    const idiomaResuelto = resolverIdiomaTablero(dependencias.leerBoardLanguage());
    if (!idiomaResuelto.ok) {
        dependencias.error(idiomaResuelto.error);
        return 1;
    }
    const idioma = idiomaResuelto.idioma;
    const textos = TEXTOS[idioma];
    if (!token) {
        dependencias.error(textos.faltaToken);
        return 1;
    }
    const padre = normalizarIdPaginaNotion(opciones.paginaPadre);
    if (!padre.ok) {
        dependencias.error(textos.padreInvalido(opciones.paginaPadre));
        return 1;
    }

    const cliente = dependencias.crearClienteNotion(token);
    const features = await crearYValidar(cliente, dependencias, textos, {
        esquema: ESQUEMA_FEATURE,
        titulo: textos.tituloFeatures,
        idioma,
        paginaPadreId: padre.id,
    });
    if (!features) return 1;

    let tareas: { databaseId: string } | null = null;
    if (opciones.conTareas) {
        tareas = await crearYValidar(
            cliente,
            dependencias,
            textos,
            { esquema: ESQUEMA_TAREA, titulo: textos.tituloTareas, idioma, paginaPadreId: padre.id },
            { clave: 'feature', dataSourceId: features.dataSourceId },
        );
        if (!tareas) {
            dependencias.error(textos.yaCreada(textos.tituloFeatures, features.databaseId));
            return 1;
        }
    }

    const { ajustes } = dependencias;
    const workflowOk = escribirSiNoExiste(
        dependencias,
        textos,
        RUTA_WORKFLOW,
        contenidoWorkflow(ajustes, idioma, opciones.conTareas),
    );
    const ejemploOk = escribirSiNoExiste(
        dependencias,
        textos,
        `${ajustes.carpetaFeatures}/${textos.nombreEjemplo}`,
        textos.ejemplo,
    );

    const variables = [`NOTION_TABLERO_DB_ID=${features.databaseId}`];
    const secrets = ['gh secret set NOTION_TOKEN', `gh secret set NOTION_TABLERO_DB_ID --body ${features.databaseId}`];
    if (tareas) {
        variables.push(`NOTION_TAREAS_DB_ID=${tareas.databaseId}`);
        secrets.push(`gh secret set NOTION_TAREAS_DB_ID --body ${tareas.databaseId}`);
    }
    if (idioma !== 'es') variables.push(`BOARD_LANGUAGE=${idioma}`);
    dependencias.log('');
    dependencias.log(textos.proximosPasos);
    dependencias.log(textos.pasoEnv);
    for (const linea of variables) dependencias.log(`   ${linea}`);
    dependencias.log(textos.pasoDryRun);
    dependencias.log(textos.pasoSecrets);
    for (const linea of secrets) dependencias.log(`   ${linea}`);
    return workflowOk && ejemploOk ? 0 : 1;
}
