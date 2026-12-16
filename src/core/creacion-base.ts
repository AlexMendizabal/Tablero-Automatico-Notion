/**
 * Cuerpo de `POST /v1/databases` (Notion-Version 2025-09-03) para crear la
 * base de una entidad con el esquema exacto que valida el sync: los nombres
 * visibles salen de los textos del idioma y los tipos de `tiposPropiedad`,
 * así que lo que crea `init` y lo que espera la sincronización no pueden
 * separarse. Incluye las propiedades opcionales: `init` crea el tablero
 * completo.
 */
import type { EsquemaEntidad, TipoPropiedadNotion } from './entities/tipos';
import type { Idioma } from './i18n';
import { clavesPropiedad, textoRico } from './schema';
import type { Estado, RichTextArray } from './types';

export interface CuerpoCrearBase {
    parent: { type: 'page_id'; page_id: string };
    title: RichTextArray;
    initial_data_source: { properties: Record<string, Record<string, unknown>> };
}

export interface OpcionesCrearBase {
    /** ID (normalizado) de la página de Notion que va a contener la base. */
    paginaPadreId: string;
    titulo: string;
    /** Data source al que apuntan las propiedades `relation` (en Tareas, el
     *  de Features). Obligatorio si el esquema tiene alguna relación. */
    destinoRelacion?: string;
}

/** Orden y color de las opciones de estado, de "sin empezar" a "terminada". */
const OPCIONES_ESTADO: ReadonlyArray<{ estado: Estado; color: string }> = [
    { estado: 'Sin empezar', color: 'gray' },
    { estado: 'En curso', color: 'blue' },
    { estado: 'QA pendiente', color: 'yellow' },
    { estado: 'Terminada', color: 'green' },
];

function configuracionPropiedad(
    tipo: TipoPropiedadNotion,
    estados: Readonly<Record<Estado, string>>,
    destinoRelacion: string | undefined,
): Record<string, unknown> {
    switch (tipo) {
        case 'select':
            // La única propiedad select es el estado derivado.
            return {
                select: { options: OPCIONES_ESTADO.map(({ estado, color }) => ({ name: estados[estado], color })) },
            };
        case 'number':
            return { number: { format: 'number' } };
        case 'relation':
            if (destinoRelacion === undefined) {
                throw new Error('construirCuerpoCrearBase: el esquema tiene una relación y falta destinoRelacion.');
            }
            return { relation: { data_source_id: destinoRelacion, type: 'single_property', single_property: {} } };
        default:
            return { [tipo]: {} };
    }
}

export function construirCuerpoCrearBase<C extends string>(
    esquema: EsquemaEntidad<C, Estado>,
    idioma: Idioma,
    opciones: OpcionesCrearBase,
): CuerpoCrearBase {
    const textos = esquema.textos[idioma];
    const properties = Object.fromEntries(
        clavesPropiedad(esquema).map((clave) => [
            textos.propiedades[clave],
            configuracionPropiedad(esquema.tiposPropiedad[clave], textos.estados, opciones.destinoRelacion),
        ]),
    );
    return {
        parent: { type: 'page_id', page_id: opciones.paginaPadreId },
        title: textoRico(opciones.titulo),
        initial_data_source: { properties },
    };
}
