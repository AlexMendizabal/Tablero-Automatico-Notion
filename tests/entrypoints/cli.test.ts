/**
 * @jest-environment node
 *
 * Tests del punto de entrada de la CLI: la detección de ejecución directa, la
 * interpretación de los argumentos y los textos de "--ayuda" y "--help".
 * Importar el módulo NO debe ejecutar `principal()` (Jest corre con su propio
 * `process.argv[1]`); el CLI real se prueba en un proceso aparte.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { AYUDA, HELP, componerDependencias, esInvocacionDirecta, interpretarArgumentos } from '../../src/entrypoints/cli';
import type { FetchInyectado } from '../../src/ports/notion';
import type { EjecutarComando } from '../../src/ports/sincronizar';
import { autorCommit, crearEjecutarFalso } from '../helpers/fixtures';

describe('esInvocacionDirecta', () => {
    test.each([
        'src/entrypoints/cli.ts',
        '/home/alguien/repo/src/entrypoints/cli.ts',
        'C:\\Proyectos\\tablero\\src\\entrypoints\\cli.ts',
        'dist/entrypoints/cli.js',
        '/repo/dist/entrypoints/cli.mjs',
        '/repo/dist/entrypoints/cli.cjs',
    ])('reconoce "%s"', (ruta) => {
        expect(esInvocacionDirecta(ruta)).toBe(true);
    });

    test.each([
        '/repo/node_modules/jest-worker/build/workers/processChild.js',
        '/repo/node_modules/.bin/jest',
        'src/app/sincronizar.ts',
        'src/entrypoints/cli.test.ts',
        'src/entrypoints/otra-cli.ts',
        '',
        undefined,
    ])('NO reconoce "%s"', (ruta) => {
        expect(esInvocacionDirecta(ruta)).toBe(false);
    });

    describe('instalada como paquete (bin "tablero-notion")', () => {
        const ARCHIVO = '/proyecto/node_modules/tablero-automatico-notion/dist/entrypoints/cli.js';
        /** `realpath` falso: el enlace de `.bin` (o el de npx) apunta al CLI compilado. */
        const resolverRuta = (ruta: string) => {
            const enlaces: Record<string, string> = {
                '/proyecto/node_modules/.bin/tablero-notion': ARCHIVO,
                '/home/u/.npm/_npx/abc/node_modules/.bin/tablero-notion': ARCHIVO,
            };
            if (ruta in enlaces) return enlaces[ruta];
            if (ruta === ARCHIVO || ruta.startsWith('/repo/')) return ruta;
            throw new Error(`ENOENT: ${ruta}`);
        };

        test.each([
            '/proyecto/node_modules/.bin/tablero-notion',
            '/home/u/.npm/_npx/abc/node_modules/.bin/tablero-notion',
        ])('reconoce el enlace "%s" que resuelve a este archivo', (ruta) => {
            expect(esInvocacionDirecta(ruta, { archivoActual: ARCHIVO, resolverRuta })).toBe(true);
        });

        test('sigue reconociendo la ruta directa al CLI compilado', () => {
            expect(esInvocacionDirecta(ARCHIVO, { archivoActual: ARCHIVO, resolverRuta })).toBe(true);
        });

        test.each([
            '/repo/node_modules/.bin/jest',
            '/no/existe/tablero-notion',
            '',
            undefined,
        ])('NO reconoce "%s" (otro archivo o ruta irresoluble)', (ruta) => {
            expect(esInvocacionDirecta(ruta, { archivoActual: ARCHIVO, resolverRuta })).toBe(false);
        });

        test('sin resolvedor inyectado usa el realpath real: el worker de Jest no es este archivo', () => {
            expect(esInvocacionDirecta(process.argv[1], { archivoActual: __filename })).toBe(false);
        });
    });
});

describe('AYUDA', () => {
    test('muestra el comando real de la CLI, no el script monolítico viejo', () => {
        expect(AYUDA).toContain('npm run sync');
        expect(AYUDA).toContain('npx tsx src/entrypoints/cli.ts');
        expect(AYUDA).not.toContain('sync-tablero-features');
    });

    test('documenta --help, --version y todas las variables de entorno', () => {
        for (const texto of ['--ayuda', '-h', '--help', '--version', '--dry-run', 'TABLERO_RAMA_BASE']) {
            expect(AYUDA).toContain(texto);
        }
    });
});

describe('HELP (English help)', () => {
    test('documents every option and environment variable in English', () => {
        for (const texto of [
            'Usage:',
            'tablero-notion',
            '--dry-run',
            '--help',
            '--ayuda',
            '--version',
            'NOTION_TOKEN',
            'NOTION_TABLERO_DB_ID',
            'BOARD_LANGUAGE',
            'NOTION_TAREAS_DB_ID',
            'TABLERO_CARPETA',
            'TABLERO_CARPETA_TAREAS',
            'TABLERO_RAMA_BASE',
        ]) {
            expect(HELP).toContain(texto);
        }
        expect(HELP).not.toContain('Uso:');
    });

    test('says that the sync output stays in Spanish', () => {
        expect(HELP).toContain('console output of a sync is in Spanish');
    });
});

describe('interpretarArgumentos', () => {
    test('--help pide la ayuda en inglés', () => {
        expect(interpretarArgumentos(['--help'])).toEqual({ tipo: 'ayuda', idioma: 'en' });
    });

    test('--ayuda y -h siguen pidiendo la ayuda en español', () => {
        expect(interpretarArgumentos(['--ayuda'])).toEqual({ tipo: 'ayuda', idioma: 'es' });
        expect(interpretarArgumentos(['-h'])).toEqual({ tipo: 'ayuda', idioma: 'es' });
    });

    test('con dos banderas de ayuda, la primera elige el idioma', () => {
        expect(interpretarArgumentos(['--ayuda', '--help'])).toEqual({ tipo: 'ayuda', idioma: 'es' });
        expect(interpretarArgumentos(['--help', '-h'])).toEqual({ tipo: 'ayuda', idioma: 'en' });
    });

    test('--version pide la versión', () => {
        expect(interpretarArgumentos(['--version'])).toEqual({ tipo: 'version' });
    });

    test('la ayuda gana a --version y a las opciones desconocidas, como antes', () => {
        expect(interpretarArgumentos(['--version', '--help'])).toEqual({ tipo: 'ayuda', idioma: 'en' });
        expect(interpretarArgumentos(['--ayuda', '--desconocida'])).toEqual({ tipo: 'ayuda', idioma: 'es' });
    });

    test('--version gana a las opciones desconocidas y a --dry-run', () => {
        expect(interpretarArgumentos(['--dry-run', '--version', '--x'])).toEqual({ tipo: 'version' });
    });

    test('--dry-run y la corrida sin argumentos siguen sincronizando', () => {
        expect(interpretarArgumentos(['--dry-run'])).toEqual({ tipo: 'sincronizar', dryRun: true });
        expect(interpretarArgumentos([])).toEqual({ tipo: 'sincronizar', dryRun: false });
    });

    test('las opciones desconocidas se informan todas, sin las conocidas', () => {
        expect(interpretarArgumentos(['--foo', '--dry-run', '-x'])).toEqual({
            tipo: 'desconocidas',
            opciones: ['--foo', '-x'],
        });
    });
});

describe('CLI real (proceso aparte)', () => {
    const raiz = path.resolve(__dirname, '..', '..');
    const cli = path.join(raiz, 'src', 'entrypoints', 'cli.ts');
    const tsx = require.resolve('tsx/cli');
    const versionPaquete = (JSON.parse(readFileSync(path.join(raiz, 'package.json'), 'utf8')) as { version: string })
        .version;
    let directorioVacio: string;

    beforeAll(() => {
        // Sin .env ni documentos: ninguna de estas corridas debe sincronizar.
        directorioVacio = mkdtempSync(path.join(tmpdir(), 'tablero-cli-'));
    });

    afterAll(() => {
        rmSync(directorioVacio, { recursive: true, force: true });
    });

    function correr(...argumentos: string[]) {
        const entorno = { ...process.env };
        for (const variable of Object.keys(entorno)) {
            if (/^(NOTION_|TABLERO_|BOARD_LANGUAGE$)/.test(variable)) delete entorno[variable];
        }
        const resultado = spawnSync(process.execPath, [tsx, cli, ...argumentos], {
            cwd: directorioVacio,
            encoding: 'utf8',
            env: entorno,
        });
        return { codigo: resultado.status, stdout: resultado.stdout, stderr: resultado.stderr };
    }

    test('--help imprime la ayuda en inglés y sale con 0', () => {
        expect(correr('--help')).toEqual({ codigo: 0, stdout: `${HELP}\n`, stderr: '' });
    }, 60_000);

    test('--ayuda sigue imprimiendo la ayuda en español y sale con 0', () => {
        expect(correr('--ayuda')).toEqual({ codigo: 0, stdout: `${AYUDA}\n`, stderr: '' });
    }, 60_000);

    test('--version imprime la versión del package.json y sale con 0', () => {
        expect(correr('--version')).toEqual({ codigo: 0, stdout: `${versionPaquete}\n`, stderr: '' });
    }, 60_000);

    test('una opción desconocida mantiene el mensaje en español, suma una pista en inglés y sale con 1', () => {
        expect(correr('--foo')).toEqual({
            codigo: 1,
            stdout: '',
            stderr:
                'Opción desconocida: --foo\n' +
                'Usá --ayuda para ver las opciones disponibles.\n' +
                'Unknown option: --foo. Use --help to see the available options.\n',
        });
    }, 60_000);

    test('init sin --parent sale con 1 y lo pide en los dos idiomas', () => {
        expect(correr('init')).toEqual({
            codigo: 1,
            stdout: '',
            stderr:
                'init necesita --parent con la URL o el ID de una página de Notion.\n' +
                'init needs --parent with the URL or ID of a Notion page.\n',
        });
    }, 60_000);

    test('init sin NOTION_TOKEN sale con 1 antes de llamar a Notion y no escribe archivos', () => {
        const resultado = correr('init', '--parent', 'a1b2c3d4e5f67890a1b2c3d4e5f67890');
        expect(resultado.codigo).toBe(1);
        expect(resultado.stderr).toContain('Falta NOTION_TOKEN');
        expect(readdirSync(directorioVacio)).toEqual([]);
    }, 60_000);
});

describe('interpretarArgumentos — init', () => {
    test('init --parent <valor> pide la inicialización sin Tareas', () => {
        expect(interpretarArgumentos(['init', '--parent', 'https://notion.so/p-abc'])).toEqual({
            tipo: 'init',
            paginaPadre: 'https://notion.so/p-abc',
            conTareas: false,
        });
    });

    test('acepta --parent=<valor> y --with-tasks en cualquier orden', () => {
        expect(interpretarArgumentos(['init', '--with-tasks', '--parent=abc'])).toEqual({
            tipo: 'init',
            paginaPadre: 'abc',
            conTareas: true,
        });
    });

    test('sin --parent, o con --parent vacío, falta el padre', () => {
        expect(interpretarArgumentos(['init'])).toEqual({ tipo: 'falta-padre' });
        expect(interpretarArgumentos(['init', '--with-tasks', '--parent'])).toEqual({ tipo: 'falta-padre' });
        expect(interpretarArgumentos(['init', '--parent='])).toEqual({ tipo: 'falta-padre' });
    });

    test('las opciones que init no conoce (incluida --dry-run) son desconocidas', () => {
        expect(interpretarArgumentos(['init', '--parent', 'abc', '--dry-run', '-x'])).toEqual({
            tipo: 'desconocidas',
            opciones: ['--dry-run', '-x'],
        });
    });

    test('la ayuda y --version siguen ganando con init', () => {
        expect(interpretarArgumentos(['init', '--help'])).toEqual({ tipo: 'ayuda', idioma: 'en' });
        expect(interpretarArgumentos(['init', '--version'])).toEqual({ tipo: 'version' });
    });

    test('--with-tasks fuera de init sigue siendo una opción desconocida', () => {
        expect(interpretarArgumentos(['--with-tasks'])).toEqual({ tipo: 'desconocidas', opciones: ['--with-tasks'] });
    });
});

describe('ayudas — init', () => {
    test.each([
        ['AYUDA', AYUDA],
        ['HELP', HELP],
    ])('%s documenta init, --parent y --with-tasks', (_nombre, texto) => {
        for (const fragmento of ['tablero-notion init --parent', '--with-tasks', 'NOTION_TOKEN']) {
            expect(texto).toContain(fragmento);
        }
    });
});

describe('componerDependencias — contribuyentes', () => {
    const componer = (ejecutar: EjecutarComando) =>
        componerDependencias({
            raizRepo: '/repo',
            ejecutar,
            fetchInyectado: jest.fn() as unknown as FetchInyectado,
            listarDocumentos: () => [],
        });

    test('el repositorio resuelve la rama base y los autores con git y el PR con gh', () => {
        const { repositorio } = componer(
            crearEjecutarFalso({
                autoresPorRama: { 'feat/x': [autorCommit('Ana', 'a@x.com', [autorCommit('Bruno', 'b@x.com')])] },
                autoresPorCommit: { abc: [autorCommit('Zoe', 'z@x.com')] },
                prs: JSON.stringify([
                    { number: 1, headRefName: 'feat/x', state: 'OPEN', createdAt: '2026-09-01T00:00:00Z', mergedAt: null, closedAt: null, author: { login: 'octocat' } },
                ]),
            }),
        );

        expect(repositorio.refRamaBase('main')).toBe('refs/remotes/origin/main');
        expect(repositorio.autoresDeRango('refs/remotes/origin/main', 'feat/x')).toEqual([
            { nombre: 'Ana', email: 'a@x.com', coautores: [{ nombre: 'Bruno', email: 'b@x.com' }] },
        ]);
        expect(repositorio.autoresDeRango('refs/remotes/origin/main', 'feat/otra')).toEqual([]);
        expect(repositorio.autoresDeCommit('abc')).toEqual([{ nombre: 'Zoe', email: 'z@x.com', coautores: [] }]);
        expect(repositorio.prs().map((pr) => pr.autor)).toEqual(['octocat']);
    });

    test('el repositorio lee con git las versiones de los documentos en las ramas', () => {
        const { repositorio } = componer(
            crearEjecutarFalso({
                documentosPorRama: {
                    HEAD: { 'odd/tasks/x.md': { contenido: 'igual', fecha: '2026-09-01T00:00:00Z' } },
                    'origin/feat/x': {
                        'odd/tasks/x.md': { contenido: 'igual', fecha: '2026-09-01T00:00:00Z' },
                        'odd/tasks/y.md': { contenido: 'nuevo', fecha: '2026-09-05T00:00:00Z' },
                    },
                },
            }),
        );

        expect(repositorio.versionesEnRamas('odd/tasks')).toEqual([
            { rama: 'feat/x', slug: 'y', contenido: 'nuevo', fecha: '2026-09-05T00:00:00Z' },
        ]);
    });

    test('sin rama base (ni origin/ ni local), refRamaBase da null', () => {
        expect(componer(crearEjecutarFalso({ ramaBase: null })).repositorio.refRamaBase('main')).toBeNull();
        expect(componer(crearEjecutarFalso({ ramaBase: 'local' })).repositorio.refRamaBase('main')).toBe('refs/heads/main');
    });
});

describe('ayudas — init y BOARD_LANGUAGE', () => {
    test('las dos ayudas dicen que los mensajes de init siguen BOARD_LANGUAGE', () => {
        expect(AYUDA).toContain('Sus mensajes siguen BOARD_LANGUAGE.');
        expect(HELP).toContain('Its messages follow BOARD_LANGUAGE.');
    });
});

describe('ayudas — paridad entre idiomas (review R2)', () => {
    /** Opciones (`--x`, `-h`) y variables de entorno que nombra una ayuda. */
    const nombrados = (texto: string) =>
        [...new Set(texto.match(/(?<![\w-])(--[a-z][a-z-]*|-h\b|[A-Z][A-Z0-9]*_[A-Z0-9_]+)/g) ?? [])].sort();

    test('AYUDA y HELP nombran las mismas opciones y variables de entorno', () => {
        expect(nombrados(HELP)).toEqual(nombrados(AYUDA));
        expect(nombrados(AYUDA)).toEqual(expect.arrayContaining(['--dry-run', '--parent', 'NOTION_TOKEN']));
    });
});

describe('cli compilado — --version (review R3)', () => {
    const raiz = path.join(__dirname, '..', '..');
    let destino = '';

    beforeAll(() => {
        destino = mkdtempSync(path.join(tmpdir(), 'tablero-dist-'));
        const tsc = require.resolve('typescript/bin/tsc');
        const build = spawnSync(
            process.execPath,
            [tsc, '-p', path.join(raiz, 'tsconfig.build.json'), '--outDir', path.join(destino, 'dist')],
            { encoding: 'utf8' },
        );
        if (build.status !== 0) throw new Error(`tsc falló: ${build.stdout}${build.stderr}`);
    }, 180_000);

    afterAll(() => {
        if (destino) rmSync(destino, { recursive: true, force: true });
    });

    const correrDist = (...argumentos: string[]) => {
        const r = spawnSync(process.execPath, [path.join(destino, 'dist', 'entrypoints', 'cli.js'), ...argumentos], {
            cwd: destino,
            encoding: 'utf8',
            env: { ...process.env, NODE_PATH: path.join(raiz, 'node_modules') },
        });
        return { codigo: r.status, stdout: r.stdout, stderr: r.stderr };
    };

    test('sin package.json junto a dist/, sale con 1 y un mensaje claro, sin stack trace', () => {
        const r = correrDist('--version');
        expect(r.codigo).toBe(1);
        expect(r.stdout).toBe('');
        expect(r.stderr).toMatch(/^No se pudo leer la versión del paquete \(.*package\.json\)\.\n$/);
    }, 60_000);

    test('con package.json en la raíz del paquete, imprime su versión', () => {
        const { version } = JSON.parse(readFileSync(path.join(raiz, 'package.json'), 'utf8')) as { version: string };
        writeFileSync(path.join(destino, 'package.json'), JSON.stringify({ version }));
        expect(correrDist('--version')).toEqual({ codigo: 0, stdout: `${version}\n`, stderr: '' });
    }, 60_000);
});
