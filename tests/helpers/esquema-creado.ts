/**
 * El esquema que Notion devuelve para una base creada con estas propiedades
 * (las de `initial_data_source.properties`): el tipo de cada una y, en las
 * relaciones, su data source destino. Lo usan los tests de creación de bases
 * para validarlo con `validarEsquemaEntidad`, igual que el sync.
 */
import type { PropiedadEsquemaNotion } from '../../src/core/types';

export function esquemaCreado(
    propiedades: Record<string, Record<string, unknown>>,
): Record<string, PropiedadEsquemaNotion> {
    return Object.fromEntries(
        Object.entries(propiedades).map(([nombre, propiedad]) => {
            const [tipo] = Object.keys(propiedad);
            const relacion = propiedad.relation as { data_source_id?: string } | undefined;
            return [nombre, relacion ? { type: tipo, relation: { data_source_id: relacion.data_source_id } } : { type: tipo }];
        }),
    );
}
