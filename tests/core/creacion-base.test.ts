/**
 * @jest-environment node
 *
 * Tests del cuerpo de `POST /v1/databases` que arma `init`: lo que se crea
 * tiene que pasar la misma validación de esquema que el sync.
 */
import { construirCuerpoCrearBase } from '../../src/core/creacion-base';
import { ESQUEMA_FEATURE } from '../../src/core/entities/feature';
import { ESQUEMA_TAREA } from '../../src/core/entities/tarea';
import type { Idioma } from '../../src/core/i18n';
import { validarEsquemaEntidad } from '../../src/core/schema';
import { esquemaCreado } from '../helpers/esquema-creado';

const PAGINA = 'a1b2c3d4e5f67890a1b2c3d4e5f67890';
const DATA_SOURCE_FEATURES = '6c4240a9-a3ce-413e-9fd0-8a51a4d0a49b';

/** El esquema que Notion devolvería para lo creado: tipo y, si es una
 *  relación, su data source destino. */
describe('construirCuerpoCrearBase', () => {
    test.each<Idioma>(['es', 'en'])('la base de Features creada pasa la validación del sync (%s)', (idioma) => {
        const cuerpo = construirCuerpoCrearBase(ESQUEMA_FEATURE, idioma, { paginaPadreId: PAGINA, titulo: 'Tablero' });
        const propiedades = cuerpo.initial_data_source.properties;

        expect(validarEsquemaEntidad(ESQUEMA_FEATURE, esquemaCreado(propiedades), idioma)).toEqual([]);
        // También la columna opcional: init crea el tablero completo.
        expect(Object.keys(propiedades)).toHaveLength(Object.keys(ESQUEMA_FEATURE.tiposPropiedad).length);
        expect(propiedades[ESQUEMA_FEATURE.textos[idioma].propiedades.contribuyentes]).toEqual({ multi_select: {} });
    });

    test('pone la página padre y el título', () => {
        const cuerpo = construirCuerpoCrearBase(ESQUEMA_FEATURE, 'es', {
            paginaPadreId: PAGINA,
            titulo: 'Tablero de features',
        });
        expect(cuerpo.parent).toEqual({ type: 'page_id', page_id: PAGINA });
        expect(cuerpo.title).toEqual([{ type: 'text', text: { content: 'Tablero de features' } }]);
    });

    test('crea las cuatro opciones de estado en el idioma del tablero, con color', () => {
        const es = construirCuerpoCrearBase(ESQUEMA_FEATURE, 'es', { paginaPadreId: PAGINA, titulo: 'T' });
        expect(es.initial_data_source.properties.Estado).toEqual({
            select: {
                options: [
                    { name: 'Sin empezar', color: 'gray' },
                    { name: 'En curso', color: 'blue' },
                    { name: 'QA pendiente', color: 'yellow' },
                    { name: 'Terminada', color: 'green' },
                ],
            },
        });
        const en = construirCuerpoCrearBase(ESQUEMA_FEATURE, 'en', { paginaPadreId: PAGINA, titulo: 'T' });
        expect(en.initial_data_source.properties.Status).toEqual({
            select: {
                options: [
                    { name: 'Not started', color: 'gray' },
                    { name: 'In progress', color: 'blue' },
                    { name: 'QA pending', color: 'yellow' },
                    { name: 'Done', color: 'green' },
                ],
            },
        });
    });

    test('"Días sin actividad" es un número sin formato', () => {
        const cuerpo = construirCuerpoCrearBase(ESQUEMA_FEATURE, 'es', { paginaPadreId: PAGINA, titulo: 'T' });
        expect(cuerpo.initial_data_source.properties['Días sin actividad']).toEqual({ number: { format: 'number' } });
    });

    test.each<Idioma>(['es', 'en'])(
        'la base de Tareas apunta su relación Feature al data source de Features y pasa la validación (%s)',
        (idioma) => {
            const cuerpo = construirCuerpoCrearBase(ESQUEMA_TAREA, idioma, {
                paginaPadreId: PAGINA,
                titulo: 'Tareas',
                destinoRelacion: DATA_SOURCE_FEATURES,
            });
            const propiedades = cuerpo.initial_data_source.properties;

            expect(propiedades.Feature).toEqual({
                relation: { data_source_id: DATA_SOURCE_FEATURES, type: 'single_property', single_property: {} },
            });
            expect(propiedades[ESQUEMA_TAREA.textos[idioma].propiedades.responsable]).toEqual({ people: {} });
            expect(
                validarEsquemaEntidad(ESQUEMA_TAREA, esquemaCreado(propiedades), idioma, {
                    feature: DATA_SOURCE_FEATURES,
                }),
            ).toEqual([]);
        },
    );

    test('una entidad con relación exige el data source destino', () => {
        expect(() => construirCuerpoCrearBase(ESQUEMA_TAREA, 'es', { paginaPadreId: PAGINA, titulo: 'T' })).toThrow(
            /destinoRelacion/,
        );
    });
});

describe('construirCuerpoCrearBase — opciones de estado (review R2)', () => {
    test('las opciones de estado van solo a la columna estado, no a cualquier select', () => {
        const conOtroSelect = {
            ...ESQUEMA_FEATURE,
            tiposPropiedad: { ...ESQUEMA_FEATURE.tiposPropiedad, slug: 'select' as const },
        };

        const { properties } = construirCuerpoCrearBase(conOtroSelect, 'es', { paginaPadreId: 'p', titulo: 't' })
            .initial_data_source;

        expect(properties.Slug).toEqual({ select: {} });
        expect((properties.Estado.select as { options: unknown[] }).options).toHaveLength(4);
    });
});
