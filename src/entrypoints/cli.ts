#!/usr/bin/env node
/**
 * Sync del estado de cada feature hacia un tablero de Notion, a partir de los
 * documentos ODD en `odd/tasks/*.md` (ver el README de este repositorio para
 * el contrato completo del documento y el esquema de la base de Notion).
 *
 * Arquitectura: núcleo puro exportado + capa de E/S fina, autoejecución solo
 * cuando `process.argv[1]` termina en el nombre de este script (no
 * `import.meta`: Jest transpila a CommonJS).
 *
 * Uso:
 *   npx tsx src/entrypoints/cli.ts [--dry-run] [--ayuda | --help | --version]
 *   tablero-notion [--dry-run] [--ayuda | --help | --version]   (instalado desde npm; compilado en dist/)
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

import { inicializar } from '../app/inicializar';
import { sincronizar } from '../app/sincronizar';
import type { AjustesProyecto } from '../core/ajustes';
import type { Idioma } from '../core/i18n';
import { AJUSTES_PROYECTO, cargarCredenciales, cargarToken, leerBoardLanguage } from '../adapters/config';
import { crearArchivosRepositorio, listarDocumentosODD } from '../adapters/fs-node';
import { obtenerAutoresDePR, obtenerOwnerRepo, obtenerPRs } from '../adapters/gh-cli';
import {
    obtenerAutoresDeCommit,
    obtenerAutoresDeRango,
    obtenerEsRepoSuperficial,
    obtenerFechaCommit,
    obtenerFechaDocumento,
    obtenerRamasConFecha,
    obtenerRefRamaBase,
    obtenerVersionesEnRamas,
} from '../adapters/git-cli';
import { crearClienteNotion, dormirPorDefecto } from '../adapters/notion-http';
import type { Credenciales, Dormir, FetchInyectado } from '../ports/notion';
import type { DependenciasSincronizar, EjecutarComando } from '../ports/sincronizar';

// ---------------------------------------------------------------------------
// Raíz de composición
// ---------------------------------------------------------------------------

/** Lo mínimo para componer las dependencias reales: el comando (git/gh) y el
 *  `fetch` inyectables, más los mismos ajustes opcionales que acepta
 *  `DependenciasSincronizar` (los tests inyectan falsos acá). */
export interface EntradaComposicion {
    raizRepo: string;
    ejecutar: EjecutarComando;
    fetchInyectado: FetchInyectado;
    listarDocumentos: DependenciasSincronizar['listarDocumentos'];
    /** Por defecto, `dormirPorDefecto` (espera real entre reintentos). */
    dormir?: Dormir;
    hoy?: Date;
    credenciales?: Credenciales | null;
    log?: (linea: string) => void;
    idioma?: Idioma;
    /** Por defecto, `AJUSTES_PROYECTO` (leídos del entorno al cargar
     *  `adapters/config.ts`). */
    ajustes?: AjustesProyecto;
}

/** Conecta los adaptadores reales (git/gh vía `ejecutar`, Notion vía
 *  `fetchInyectado`, configuración vía `.env`/entorno) con los puertos de la
 *  orquestación. Único lugar donde la app y los adaptadores se encuentran. */
export function componerDependencias(entrada: EntradaComposicion): DependenciasSincronizar {
    const { ejecutar, fetchInyectado } = entrada;
    const dormir = entrada.dormir ?? dormirPorDefecto;
    return {
        raizRepo: entrada.raizRepo,
        listarDocumentos: entrada.listarDocumentos,
        repositorio: {
            esRepoSuperficial: () => obtenerEsRepoSuperficial(ejecutar),
            fechaCommit: (sha) => obtenerFechaCommit(ejecutar, sha),
            fechaDocumento: (rutaRelativa) => obtenerFechaDocumento(ejecutar, rutaRelativa),
            ramasConFecha: () => obtenerRamasConFecha(ejecutar),
            versionesEnRamas: (carpeta) => obtenerVersionesEnRamas(ejecutar, carpeta),
            prs: () => obtenerPRs(ejecutar),
            ownerRepo: () => obtenerOwnerRepo(ejecutar),
            refRamaBase: (ramaBase) => obtenerRefRamaBase(ejecutar, ramaBase),
            autoresDeRango: (base, rama) => obtenerAutoresDeRango(ejecutar, base, rama),
            autoresDeCommit: (sha) => obtenerAutoresDeCommit(ejecutar, sha),
            autoresDePR: (numero) => obtenerAutoresDePR(ejecutar, numero),
        },
        configuracion: { cargarCredenciales, leerBoardLanguage },
        crearClienteNotion: (token) => crearClienteNotion(fetchInyectado, token, dormir),
        ajustes: entrada.ajustes ?? AJUSTES_PROYECTO,
        hoy: entrada.hoy,
        credenciales: entrada.credenciales,
        log: entrada.log,
        idioma: entrada.idioma,
    };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export const AYUDA = `
Sync del estado de las features (odd/tasks/*.md) y, si las hay, de las
tareas (odd/tareas/*.md) hacia Notion.

Uso:
  npm run sync -- [--dry-run] [--ayuda | --help | --version]
  npx tsx src/entrypoints/cli.ts [--dry-run] [--ayuda | --help | --version]
  tablero-notion [--dry-run] [--ayuda | --help | --version]   (instalado desde npm)

  --dry-run   No escribe en Notion. Sin credenciales, imprime las filas
              calculadas desde el repositorio. Con credenciales, consulta
              Notion en modo lectura e imprime el plan (altas/actualizaciones/
              huérfanas) sin escribir nada.
  --ayuda     Muestra esta ayuda (también -h).
  --help      Muestra esta ayuda en inglés.
  --version   Muestra la versión instalada.

Crear el tablero (una sola vez):
  tablero-notion init --parent <URL o ID de una página de Notion> [--with-tasks]
              Crea en Notion la base de Features como hija de esa página
              (compartida con la integración), escribe el workflow
              .github/workflows/tablero-notion.yml y un documento de ejemplo
              sin pisar archivos existentes, e imprime los próximos pasos.
              Necesita NOTION_TOKEN. Sus mensajes siguen BOARD_LANGUAGE.
  --with-tasks  Con init: crea también la base de Tareas.

Variables de entorno requeridas (salvo con --dry-run):
  NOTION_TOKEN
  NOTION_TABLERO_DB_ID

Variables de entorno opcionales:
  BOARD_LANGUAGE           Idioma del tablero de Notion: "es" (por defecto) o "en".
  NOTION_TAREAS_DB_ID      Base de Notion de las Tareas. Sin ella, las Tareas no
                           se escriben en Notion.
  TABLERO_CARPETA          Carpeta de las Features (por defecto, odd/tasks).
  TABLERO_CARPETA_TAREAS   Carpeta de las Tareas (por defecto, odd/tareas).
  TABLERO_RAMA_BASE        Rama base de los enlaces "Documento" y de los
                           contribuyentes (por defecto, main).
`;

/** La misma ayuda en inglés (`--help`). La salida de una corrida sigue en
 *  español; lo dice el propio texto. */
export const HELP = `
Syncs the status of the features (odd/tasks/*.md) and, if there are any, of
the tasks (odd/tareas/*.md) to Notion.

Usage:
  npm run sync -- [--dry-run] [--help | --ayuda | --version]
  npx tsx src/entrypoints/cli.ts [--dry-run] [--help | --ayuda | --version]
  tablero-notion [--dry-run] [--help | --ayuda | --version]   (installed from npm)

  --dry-run   Never writes to Notion. Without credentials, prints the rows
              computed from the repository. With credentials, reads Notion
              and prints the plan (creations, updates, orphans) without
              writing anything.
  --help      Shows this help.
  --ayuda     Shows this help in Spanish (also -h).
  --version   Prints the installed version.

Create the board (once):
  tablero-notion init --parent <URL or ID of a Notion page> [--with-tasks]
              Creates the Features database in Notion as a child of that
              page (shared with the integration), writes the workflow
              .github/workflows/tablero-notion.yml and an example document
              without overwriting existing files, and prints the next steps.
              Needs NOTION_TOKEN. Its messages follow BOARD_LANGUAGE.
  --with-tasks  With init: also creates the Tasks database.

The console output of a sync is in Spanish. BOARD_LANGUAGE only sets the
language of the Notion board.

Required environment variables (except with --dry-run):
  NOTION_TOKEN
  NOTION_TABLERO_DB_ID

Optional environment variables:
  BOARD_LANGUAGE           Language of the Notion board: "es" (default) or "en".
  NOTION_TAREAS_DB_ID      Notion database of the Tasks. Without it, Tasks are
                           not written to Notion.
  TABLERO_CARPETA          Folder of the Features (default: odd/tasks).
  TABLERO_CARPETA_TAREAS   Folder of the Tasks (default: odd/tareas).
  TABLERO_RAMA_BASE        Base branch of the "Document" links and of the
                           contributors (default: main).
`;

/** Qué pide la línea de comandos. */
export type AccionCli =
    | { tipo: 'ayuda'; idioma: Idioma }
    | { tipo: 'version' }
    | { tipo: 'desconocidas'; opciones: string[] }
    | { tipo: 'sincronizar'; dryRun: boolean }
    | { tipo: 'init'; paginaPadre: string; conTareas: boolean }
    | { tipo: 'falta-padre' };

const BANDERAS_AYUDA: Record<string, Idioma> = { '--ayuda': 'es', '-h': 'es', '--help': 'en' };
const OPCIONES_CONOCIDAS = new Set([...Object.keys(BANDERAS_AYUDA), '--version', '--dry-run']);

/** Opciones de `init` (sin el subcomando): `--parent <valor>` o
 *  `--parent=<valor>`, y `--with-tasks`. */
function interpretarInit(argumentos: string[]): AccionCli {
    let paginaPadre = '';
    let conTareas = false;
    const desconocidas: string[] = [];
    for (let i = 0; i < argumentos.length; i++) {
        const argumento = argumentos[i];
        if (argumento === '--with-tasks') {
            conTareas = true;
        } else if (argumento === '--parent') {
            const siguiente = argumentos[i + 1];
            if (siguiente !== undefined && !siguiente.startsWith('-')) {
                paginaPadre = siguiente;
                i++;
            }
        } else if (argumento.startsWith('--parent=')) {
            paginaPadre = argumento.slice('--parent='.length);
        } else {
            desconocidas.push(argumento);
        }
    }
    if (desconocidas.length > 0) return { tipo: 'desconocidas', opciones: desconocidas };
    if (paginaPadre === '') return { tipo: 'falta-padre' };
    return { tipo: 'init', paginaPadre, conTareas };
}

/** Interpreta los argumentos, en este orden de precedencia: la ayuda (la
 *  primera bandera de ayuda elige el idioma: `--help` inglés, `--ayuda` y
 *  `-h` español), `--version`, el subcomando `init` (ver `interpretarInit`),
 *  las opciones desconocidas y, si no hubo nada de eso, la sincronización. */
export function interpretarArgumentos(argumentos: string[]): AccionCli {
    const ayuda = argumentos.find((a) => Object.hasOwn(BANDERAS_AYUDA, a));
    if (ayuda !== undefined) return { tipo: 'ayuda', idioma: BANDERAS_AYUDA[ayuda] };
    if (argumentos.includes('--version')) return { tipo: 'version' };
    if (argumentos[0] === 'init') return interpretarInit(argumentos.slice(1));
    const desconocidas = argumentos.filter((a) => !OPCIONES_CONOCIDAS.has(a));
    if (desconocidas.length > 0) return { tipo: 'desconocidas', opciones: desconocidas };
    return { tipo: 'sincronizar', dryRun: argumentos.includes('--dry-run') };
}

/** Versión del paquete, leída de su `package.json`: dos niveles arriba de
 *  este archivo, tanto en `src/entrypoints/` (tsx) como en
 *  `dist/entrypoints/` (paquete de npm y GitHub Action). Si no se puede
 *  leer, devuelve la ruta intentada. */
function leerVersionPaquete(): { version: string } | { ruta: string } {
    const ruta = path.join(__dirname, '..', '..', 'package.json');
    try {
        const { version } = JSON.parse(readFileSync(ruta, 'utf8')) as { version?: unknown };
        return typeof version === 'string' ? { version } : { ruta };
    } catch {
        return { ruta };
    }
}

function principal(argumentos: string[]): void {
    const accion = interpretarArgumentos(argumentos);
    if (accion.tipo === 'ayuda') {
        console.log(accion.idioma === 'en' ? HELP : AYUDA);
        process.exit(0);
    }
    if (accion.tipo === 'version') {
        const leida = leerVersionPaquete();
        if ('ruta' in leida) {
            console.error(`No se pudo leer la versión del paquete (${leida.ruta}).`);
            process.exit(1);
        }
        console.log(leida.version);
        process.exit(0);
    }
    if (accion.tipo === 'desconocidas') {
        const lista = accion.opciones.join(', ');
        console.error(`Opción desconocida: ${lista}`);
        console.error('Usá --ayuda para ver las opciones disponibles.');
        console.error(`Unknown option: ${lista}. Use --help to see the available options.`);
        process.exit(1);
    }
    if (accion.tipo === 'falta-padre') {
        // Todavía no se leyó el .env (ni BOARD_LANGUAGE): en los dos idiomas.
        console.error('init necesita --parent con la URL o el ID de una página de Notion.');
        console.error('init needs --parent with the URL or ID of a Notion page.');
        process.exit(1);
    }

    const raizRepo = process.cwd();
    const fetchInyectado: FetchInyectado = (url, init) => fetch(url, init as RequestInit);

    if (accion.tipo === 'init') {
        inicializar(
            { paginaPadre: accion.paginaPadre, conTareas: accion.conTareas },
            {
                cargarToken: () => cargarToken(raizRepo),
                leerBoardLanguage,
                crearClienteNotion: (token) => crearClienteNotion(fetchInyectado, token, dormirPorDefecto),
                ajustes: AJUSTES_PROYECTO,
                archivos: crearArchivosRepositorio(raizRepo),
                log: (linea) => console.log(linea),
                error: (linea) => console.error(linea),
            },
        )
            .then((codigo) => process.exit(codigo))
            .catch((error: unknown) => {
                console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
                process.exit(1);
            });
        return;
    }
    const { dryRun } = accion;

    const ejecutar: EjecutarComando = (comando, args) =>
        execFileSync(comando, args, { encoding: 'utf8', cwd: raizRepo, maxBuffer: 1024 * 1024 * 32 });

    sincronizar(
        { dryRun },
        componerDependencias({
            raizRepo,
            ejecutar,
            fetchInyectado,
            listarDocumentos: (carpeta, opciones) => listarDocumentosODD(raizRepo, carpeta, opciones),
            log: (linea) => console.log(linea),
        }),
    )
        .then((resumen) => {
            // El resumen final (contadores o el aviso de "no calculado", más
            // los errores de formato) ya se imprimió dentro de "sincronizar"
            // vía el "log" inyectado — acá solo queda salir con su código.
            process.exit(resumen.codigo);
        })
        .catch((error: unknown) => {
            console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
            process.exit(1);
        });
}

/**
 * `true` si `rutaScript` (normalmente `process.argv[1]`) es este punto de
 * entrada: `src/entrypoints/cli.ts` vía tsx, o el `.js`/`.mjs`/`.cjs`
 * compilado, con separadores `/` o `\` (Windows). Instalado como paquete,
 * `process.argv[1]` puede ser el enlace del bin (`node_modules/.bin/
 * tablero-notion`, también vía npx), que no termina en ese nombre: con
 * `contexto`, además se lo reconoce si resuelve (realpath) al mismo archivo
 * que `archivoActual`. Cualquier otra ruta (el worker de Jest, otro módulo,
 * una ruta irresoluble) da `false`.
 */
export function esInvocacionDirecta(
    rutaScript: string | undefined,
    contexto?: { archivoActual: string; resolverRuta?: (ruta: string) => string },
): boolean {
    if (/(^|\/)entrypoints\/cli\.(ts|js|mjs|cjs)$/.test((rutaScript ?? '').replace(/\\/g, '/'))) return true;
    if (!rutaScript || !contexto) return false;
    const resolverRuta = contexto.resolverRuta ?? ((ruta: string) => realpathSync(ruta));
    try {
        return resolverRuta(rutaScript) === resolverRuta(contexto.archivoActual);
    } catch {
        return false;
    }
}

/**
 * Se ejecuta solo cuando el script se invoca directamente (tsx/node), nunca
 * cuando lo importa un test. Se compara contra `process.argv[1]` en vez de
 * `import.meta.url` porque Jest transpila este archivo a CommonJS.
 */
if (esInvocacionDirecta(process.argv[1], { archivoActual: __filename })) {
    principal(process.argv.slice(2));
}
