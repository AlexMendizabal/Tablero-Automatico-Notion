/**
 * @jest-environment node
 *
 * Tests de `inicializar` (comando `init`): crea las bases de Notion con el
 * esquema que valida el sync, escribe el workflow y un documento de ejemplo
 * sin pisar archivos, e imprime los próximos pasos.
 */
import { type DependenciasInicializar, inicializar } from '../../src/app/inicializar';
import { AJUSTES_POR_DEFECTO, type AjustesProyecto } from '../../src/core/ajustes';
import type { CuerpoCrearBase } from '../../src/core/creacion-base';
import { parsearDocumento } from '../../src/core/parse';
import type { PropiedadEsquemaNotion } from '../../src/core/types';
import type { ClienteNotion } from '../../src/ports/notion';

const PAGINA = 'a1b2c3d4e5f67890a1b2c3d4e5f67890';
const URL_PAGINA = `https://www.notion.so/miworkspace/Proyecto-${PAGINA}`;
const WORKFLOW = '.github/workflows/tablero-notion.yml';

/** El esquema que Notion devuelve para una base creada con `cuerpo`. */
function esquemaDe(cuerpo: CuerpoCrearBase): Record<string, PropiedadEsquemaNotion> {
    return Object.fromEntries(
        Object.entries(cuerpo.initial_data_source.properties).map(([nombre, propiedad]) => {
            const [tipo] = Object.keys(propiedad);
            const relacion = propiedad.relation as { data_source_id?: string } | undefined;
            return [nombre, relacion ? { type: tipo, relation: { data_source_id: relacion.data_source_id } } : { type: tipo }];
        }),
    );
}

interface Escenario {
    token?: string | null;
    boardLanguage?: string;
    ajustes?: AjustesProyecto;
    archivosExistentes?: Record<string, string>;
    /** Falla la creación número N (1 = Features, 2 = Tareas). */
    fallaCreacion?: number;
    /** Esquema que Notion devuelve en vez del creado. */
    esquemaRoto?: boolean;
}

function preparar(escenario: Escenario = {}) {
    const cuerpos: CuerpoCrearBase[] = [];
    const esquemas = new Map<string, Record<string, PropiedadEsquemaNotion>>();
    const archivos = new Map<string, string>(Object.entries(escenario.archivosExistentes ?? {}));
    const escritos: string[] = [];
    const salida: string[] = [];
    const errores: string[] = [];
    const tokensUsados: string[] = [];

    const cliente: ClienteNotion = {
        async crearBase(cuerpo) {
            cuerpos.push(cuerpo);
            const n = cuerpos.length;
            if (escenario.fallaCreacion === n) {
                throw new Error('Notion respondió 404 (object_not_found) en POST /databases');
            }
            const dataSourceId = `ds-${n}`;
            esquemas.set(dataSourceId, escenario.esquemaRoto ? { Feature: { type: 'title' } } : esquemaDe(cuerpo));
            return { databaseId: `db${n}`.padEnd(32, '0'), dataSourceId };
        },
        async obtenerEsquema(dataSourceId) {
            return esquemas.get(dataSourceId) ?? {};
        },
        obtenerDataSourceId: () => Promise.reject(new Error('no esperado')),
        listarTodasLasPaginas: () => Promise.reject(new Error('no esperado')),
        crearPagina: () => Promise.reject(new Error('no esperado')),
        actualizarPropiedades: () => Promise.reject(new Error('no esperado')),
        reescribirCuerpo: () => Promise.reject(new Error('no esperado')),
    };

    const dependencias: DependenciasInicializar = {
        cargarToken: () => (escenario.token === undefined ? 'secret_x' : escenario.token),
        leerBoardLanguage: () => escenario.boardLanguage,
        crearClienteNotion: (token) => {
            tokensUsados.push(token);
            return cliente;
        },
        ajustes: escenario.ajustes ?? AJUSTES_POR_DEFECTO,
        archivos: {
            existe: (ruta) => archivos.has(ruta),
            escribir: (ruta, contenido) => {
                archivos.set(ruta, contenido);
                escritos.push(ruta);
            },
        },
        log: (linea) => salida.push(linea),
        error: (linea) => errores.push(linea),
    };
    return { dependencias, cuerpos, archivos, escritos, salida, errores, tokensUsados };
}

const textoDe = (lineas: string[]) => lineas.join('\n');

describe('inicializar — base de Features', () => {
    test('crea Features bajo la página (ID o URL), valida el esquema e imprime el ID', async () => {
        const p = preparar();

        const codigo = await inicializar({ paginaPadre: URL_PAGINA, conTareas: false }, p.dependencias);

        expect(codigo).toBe(0);
        expect(p.tokensUsados).toEqual(['secret_x']);
        expect(p.cuerpos).toHaveLength(1);
        expect(p.cuerpos[0].parent).toEqual({ type: 'page_id', page_id: PAGINA });
        expect(p.cuerpos[0].title).toEqual([{ type: 'text', text: { content: 'Tablero de features' } }]);
        expect(Object.keys(p.cuerpos[0].initial_data_source.properties)).toContain('Días sin actividad');
        expect(textoDe(p.salida)).toContain(`Base "Tablero de features" creada: ${'db1'.padEnd(32, '0')}`);
        expect(p.errores).toEqual([]);
    });

    test('sin --with-tasks no crea la base de Tareas', async () => {
        const p = preparar();
        await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);
        expect(p.cuerpos).toHaveLength(1);
        expect(p.archivos.get(WORKFLOW)).not.toContain('notion-tasks-database-id');
    });

    test('en inglés crea la base con los nombres en inglés y escribe en inglés', async () => {
        const p = preparar({ boardLanguage: 'en' });

        const codigo = await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);

        expect(codigo).toBe(0);
        expect(p.cuerpos[0].title).toEqual([{ type: 'text', text: { content: 'Feature board' } }]);
        expect(Object.keys(p.cuerpos[0].initial_data_source.properties)).toContain('Days inactive');
        expect(textoDe(p.salida)).toContain(`Database "Feature board" created: ${'db1'.padEnd(32, '0')}`);
        expect(textoDe(p.salida)).toContain('Next steps:');
    });
});

describe('inicializar — base de Tareas (--with-tasks)', () => {
    test('crea Tareas con la relación Feature al data source de Features', async () => {
        const p = preparar();

        const codigo = await inicializar({ paginaPadre: PAGINA, conTareas: true }, p.dependencias);

        expect(codigo).toBe(0);
        expect(p.cuerpos).toHaveLength(2);
        expect(p.cuerpos[1].title).toEqual([{ type: 'text', text: { content: 'Tareas' } }]);
        expect(p.cuerpos[1].initial_data_source.properties.Feature).toEqual({
            relation: { data_source_id: 'ds-1', type: 'single_property', single_property: {} },
        });
        const salida = textoDe(p.salida);
        expect(salida).toContain(`Base "Tareas" creada: ${'db2'.padEnd(32, '0')}`);
        expect(salida).toContain(`NOTION_TAREAS_DB_ID=${'db2'.padEnd(32, '0')}`);
        expect(p.archivos.get(WORKFLOW)).toContain('notion-tasks-database-id: ${{ secrets.NOTION_TAREAS_DB_ID }}');
    });

    test('si falla Tareas después de crear Features, sale con 1 e informa el ID de Features', async () => {
        const p = preparar({ fallaCreacion: 2 });

        const codigo = await inicializar({ paginaPadre: PAGINA, conTareas: true }, p.dependencias);

        expect(codigo).toBe(1);
        expect(textoDe(p.salida)).toContain(`Base "Tablero de features" creada: ${'db1'.padEnd(32, '0')}`);
        expect(textoDe(p.errores)).toContain('404');
        // Sin bases completas, no se escribe ningún archivo.
        expect(p.escritos).toEqual([]);
    });
});

describe('inicializar — archivos del repositorio', () => {
    test('escribe el workflow y un documento de ejemplo válido para el parser', async () => {
        const p = preparar();

        await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);

        expect(p.escritos).toEqual([WORKFLOW, 'odd/tasks/ejemplo-feature.md']);
        const workflow = p.archivos.get(WORKFLOW) ?? '';
        expect(workflow).toContain('uses: AlexMendizabal/Tablero-Automatico-Notion@v2');
        expect(workflow).toContain('fetch-depth: 0');
        expect(workflow).toContain('notion-token: ${{ secrets.NOTION_TOKEN }}');
        expect(workflow).toContain('notion-database-id: ${{ secrets.NOTION_TABLERO_DB_ID }}');
        expect(workflow).toContain('board-language: es');
        expect(workflow).toContain("paths: ['odd/tasks/**', 'odd/tareas/**']");
        const ejemplo = parsearDocumento('ejemplo-feature', p.archivos.get('odd/tasks/ejemplo-feature.md') ?? '');
        expect(ejemplo.ok).toBe(true);
        expect(textoDe(p.salida)).toContain(`Creado: ${WORKFLOW}`);
    });

    test('el documento de ejemplo en inglés usa branches y ## Tasks, y también es válido', async () => {
        const p = preparar({ boardLanguage: 'en' });

        await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);

        const ejemplo = p.archivos.get('odd/tasks/example-feature.md') ?? '';
        expect(ejemplo).toContain('branches:');
        expect(ejemplo).toContain('## Tasks');
        expect(parsearDocumento('example-feature', ejemplo).ok).toBe(true);
        expect(p.archivos.get(WORKFLOW)).toContain('board-language: en');
    });

    test('nunca pisa un archivo existente: lo informa como salteado', async () => {
        const p = preparar({ archivosExistentes: { [WORKFLOW]: 'mío' } });

        const codigo = await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);

        expect(codigo).toBe(0);
        expect(p.archivos.get(WORKFLOW)).toBe('mío');
        expect(p.escritos).toEqual(['odd/tasks/ejemplo-feature.md']);
        expect(textoDe(p.salida)).toContain(`Ya existe ${WORKFLOW}: no se modifica.`);
    });

    test('usa las carpetas configuradas para el ejemplo y los filtros del workflow', async () => {
        const p = preparar({
            ajustes: { ...AJUSTES_POR_DEFECTO, carpetaFeatures: 'docs/features', carpetaTareas: 'docs/tareas' },
        });

        await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);

        expect(p.escritos).toContain('docs/features/ejemplo-feature.md');
        expect(p.archivos.get(WORKFLOW)).toContain("paths: ['docs/features/**', 'docs/tareas/**']");
        // Carpetas no estándar: el workflow se las pasa a la Action.
        expect(p.archivos.get(WORKFLOW)).toContain('features-folder: docs/features');
        expect(p.archivos.get(WORKFLOW)).toContain('tasks-folder: docs/tareas');
    });
});

describe('inicializar — próximos pasos', () => {
    test('imprime las variables del .env y los secrets con los IDs creados', async () => {
        const p = preparar();

        await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);

        const salida = textoDe(p.salida);
        expect(salida).toContain('Próximos pasos:');
        expect(salida).toContain(`NOTION_TABLERO_DB_ID=${'db1'.padEnd(32, '0')}`);
        expect(salida).toContain('npx tablero-notion --dry-run');
        expect(salida).toContain('gh secret set NOTION_TOKEN');
        expect(salida).toContain(`gh secret set NOTION_TABLERO_DB_ID --body ${'db1'.padEnd(32, '0')}`);
        expect(salida).not.toContain('NOTION_TAREAS_DB_ID');
        // El token nunca se imprime.
        expect(salida).not.toContain('secret_x');
    });
});

describe('inicializar — errores (sale con 1)', () => {
    test('sin NOTION_TOKEN, antes de llamar a Notion', async () => {
        const p = preparar({ token: null });

        const codigo = await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);

        expect(codigo).toBe(1);
        expect(p.tokensUsados).toEqual([]);
        expect(textoDe(p.errores)).toContain('Falta NOTION_TOKEN');
        expect(p.escritos).toEqual([]);
    });

    test('un padre que no es un ID ni una URL de página, antes de llamar a Notion', async () => {
        const p = preparar();

        const codigo = await inicializar({ paginaPadre: 'mi-pagina', conTareas: false }, p.dependencias);

        expect(codigo).toBe(1);
        expect(p.cuerpos).toEqual([]);
        expect(textoDe(p.errores)).toContain('--parent no es el ID ni la URL de una página de Notion: "mi-pagina"');
    });

    test('un BOARD_LANGUAGE inválido, antes de llamar a Notion', async () => {
        const p = preparar({ boardLanguage: 'fr' });

        const codigo = await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);

        expect(codigo).toBe(1);
        expect(p.cuerpos).toEqual([]);
        expect(textoDe(p.errores)).toContain('BOARD_LANGUAGE tiene un valor inválido');
    });

    test('un error de Notion al crear Features sugiere compartir la página y no escribe archivos', async () => {
        const p = preparar({ fallaCreacion: 1 });

        const codigo = await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);

        expect(codigo).toBe(1);
        expect(textoDe(p.errores)).toContain('404');
        expect(textoDe(p.errores)).toContain('compartida con la integración');
        expect(p.escritos).toEqual([]);
    });

    test('un esquema creado que no valida sale con 1 y nombra las columnas', async () => {
        const p = preparar({ esquemaRoto: true });

        const codigo = await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);

        expect(codigo).toBe(1);
        expect(textoDe(p.errores)).toContain('Slug');
        expect(p.escritos).toEqual([]);
    });
});

describe('inicializar — fallas después de crear una base (advisories del verificador)', () => {
    test('si falla Tareas, dice cómo no duplicar la base de Features ya creada', async () => {
        const p = preparar({ fallaCreacion: 2 });

        await inicializar({ paginaPadre: PAGINA, conTareas: true }, p.dependencias);

        const errores = textoDe(p.errores);
        expect(errores).toContain(
            `La base "Tablero de features" ya quedó creada (${'db1'.padEnd(32, '0')}): ` +
                'borrala en Notion antes de volver a correr init, para no duplicarla.',
        );
    });

    test('si falla la lectura del esquema, el error nombra la base y su ID', async () => {
        const p = preparar();
        p.dependencias.crearClienteNotion = () => {
            const base = preparar().dependencias.crearClienteNotion('x');
            return { ...base, obtenerEsquema: () => Promise.reject(new Error('lectura falló')) };
        };

        const codigo = await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);

        expect(codigo).toBe(1);
        const errores = textoDe(p.errores);
        expect(errores).toContain('No se pudo leer el esquema de la base "Tablero de features": lectura falló');
        expect(errores).toContain(`ya quedó creada (${'db1'.padEnd(32, '0')})`);
    });

    test('si falla escribir un archivo, sale con 1 pero igual imprime los próximos pasos', async () => {
        const p = preparar();
        p.dependencias.archivos = {
            existe: () => false,
            escribir: (ruta) => {
                if (ruta === WORKFLOW) throw new Error('EACCES');
                p.escritos.push(ruta);
            },
        };

        const codigo = await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);

        expect(codigo).toBe(1);
        expect(textoDe(p.errores)).toContain(`No se pudo escribir ${WORKFLOW}: EACCES`);
        expect(p.escritos).toEqual(['odd/tasks/ejemplo-feature.md']);
        expect(textoDe(p.salida)).toContain(`NOTION_TABLERO_DB_ID=${'db1'.padEnd(32, '0')}`);
    });

    test('en inglés el documento de ejemplo se llama example-feature.md', async () => {
        const p = preparar({ boardLanguage: 'en' });

        await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);

        expect(p.escritos).toEqual([WORKFLOW, 'odd/tasks/example-feature.md']);
    });
});

describe('inicializar — data source que Notion no devuelve al crear (review R3)', () => {
    test('lo lee de la base creada y sigue', async () => {
        const p = preparar();
        const base = p.dependencias.crearClienteNotion('x');
        const leidos: string[] = [];
        p.dependencias.crearClienteNotion = () => ({
            ...base,
            crearBase: async (cuerpo) => ({ ...(await base.crearBase(cuerpo)), dataSourceId: undefined }),
            obtenerDataSourceId: async (databaseId) => {
                leidos.push(databaseId);
                return 'ds-1';
            },
        });

        const codigo = await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);

        expect(codigo).toBe(0);
        expect(leidos).toEqual(['db1'.padEnd(32, '0')]);
    });

    test('si esa lectura falla, avisa que la base ya quedó creada', async () => {
        const p = preparar();
        const base = p.dependencias.crearClienteNotion('x');
        p.dependencias.crearClienteNotion = () => ({
            ...base,
            crearBase: async (cuerpo) => ({ ...(await base.crearBase(cuerpo)), dataSourceId: undefined }),
            obtenerDataSourceId: () => Promise.reject(new Error('timeout')),
        });

        const codigo = await inicializar({ paginaPadre: PAGINA, conTareas: false }, p.dependencias);

        expect(codigo).toBe(1);
        const errores = textoDe(p.errores);
        expect(errores).toContain('No se pudo leer el esquema de la base "Tablero de features": timeout');
        expect(errores).toContain(`ya quedó creada (${'db1'.padEnd(32, '0')})`);
        expect(errores).not.toContain('compartida con la integración');
        expect(p.escritos).toEqual([]);
    });
});
