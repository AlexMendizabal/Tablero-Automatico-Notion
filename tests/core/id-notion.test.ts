/**
 * @jest-environment node
 *
 * Tests de normalización del ID de la base de Notion (núcleo).
 *
 * Los casos NO leen `odd/tasks/` real: los documentos son strings fixture
 * dentro del propio test (convención de la casa, ver
 * `validar-rutas-docs.test.ts`), así que mover o editar un archivo del repo
 * no puede volver estos tests rojos por accidente.
 */
import { normalizarIdBaseNotion, normalizarIdPaginaNotion } from '../../src/core/id-notion';

import '../helpers/aislar-board-language';

// ---------------------------------------------------------------------------
// normalizarIdBaseNotion (T7)
// ---------------------------------------------------------------------------

describe('normalizarIdBaseNotion (T7)', () => {
    const ID_32_HEX = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4';
    const ID_DASHED = 'a1b2c3d4-e5f6-a1b2-c3d4-e5f6a1b2c3d4';

    test('acepta el ID "pelado" de 32 hex tal cual', () => {
        const resultado = normalizarIdBaseNotion(ID_32_HEX);
        expect(resultado).toEqual({ ok: true, id: ID_32_HEX });
    });

    test('acepta el ID en mayúsculas y lo normaliza a minúsculas', () => {
        const resultado = normalizarIdBaseNotion(ID_32_HEX.toUpperCase());
        expect(resultado).toEqual({ ok: true, id: ID_32_HEX });
    });

    test('acepta el UUID con guiones y lo normaliza a la misma forma que el ID pelado', () => {
        const resultado = normalizarIdBaseNotion(ID_DASHED);
        expect(resultado).toEqual({ ok: true, id: ID_32_HEX });
    });

    test('recorta espacios alrededor del valor', () => {
        const resultado = normalizarIdBaseNotion(`  ${ID_32_HEX}  `);
        expect(resultado).toEqual({ ok: true, id: ID_32_HEX });
    });

    test('extrae el ID de una URL completa con "?v=" (el error real que motivó esta función)', () => {
        const resultado = normalizarIdBaseNotion(
            `https://www.notion.so/miworkspace/Tablero-de-Features-${ID_32_HEX}?v=${'0'.repeat(32)}`,
        );
        expect(resultado).toEqual({ ok: true, id: ID_32_HEX });
    });

    test('extrae el ID de una URL sin título ni "?v="', () => {
        const resultado = normalizarIdBaseNotion(`https://www.notion.so/${ID_32_HEX}`);
        expect(resultado).toEqual({ ok: true, id: ID_32_HEX });
    });

    test('extrae el ID de una URL de "notion.site" (workspace publicado)', () => {
        const resultado = normalizarIdBaseNotion(`https://miworkspace.notion.site/Tablero-${ID_32_HEX}?pvs=4`);
        expect(resultado).toEqual({ ok: true, id: ID_32_HEX });
    });

    test('extrae el UUID con guiones cuando es el último segmento de la URL', () => {
        const resultado = normalizarIdBaseNotion(`https://www.notion.so/miworkspace/${ID_DASHED}`);
        expect(resultado).toEqual({ ok: true, id: ID_32_HEX });
    });

    test('un valor sin ningún ID de Notion reconocible falla con un mensaje claro que no repite el valor crudo', () => {
        const valorCrudo = 'esto-no-es-un-id-de-notion-secreto-xyz';
        const resultado = normalizarIdBaseNotion(valorCrudo);
        expect(resultado.ok).toBe(false);
        if (!resultado.ok) {
            expect(resultado.error).not.toContain(valorCrudo);
            expect(resultado.error).toMatch(/32/);
            expect(resultado.error).toMatch(/url/i);
            expect(resultado.error).toMatch(/vista/i);
        }
    });

    test('una cadena vacía o solo espacios falla', () => {
        const resultado = normalizarIdBaseNotion('   ');
        expect(resultado.ok).toBe(false);
    });
});

describe('normalizarIdBaseNotion — variable de entorno en el mensaje', () => {
    test('por defecto nombra NOTION_TABLERO_DB_ID; para Tareas, la variable recibida', () => {
        const features = normalizarIdBaseNotion('no-es-un-id');
        const tareas = normalizarIdBaseNotion('no-es-un-id', 'NOTION_TAREAS_DB_ID');

        expect(!features.ok && features.error).toMatch(/^NOTION_TABLERO_DB_ID no contiene un ID de base de Notion/);
        expect(!tareas.ok && tareas.error).toMatch(/^NOTION_TAREAS_DB_ID no contiene un ID de base de Notion/);
        expect(normalizarIdBaseNotion('0123456789abcdef0123456789abcdef', 'NOTION_TAREAS_DB_ID')).toEqual({
            ok: true,
            id: '0123456789abcdef0123456789abcdef',
        });
    });
});

describe('normalizarIdPaginaNotion', () => {
    test('acepta la URL o el ID de una página y devuelve 32 hex en minúscula', () => {
        const id = 'A1B2C3D4E5F67890A1B2C3D4E5F67890';
        expect(normalizarIdPaginaNotion(`https://www.notion.so/ws/Proyecto-${id}?pvs=4`)).toEqual({
            ok: true,
            id: id.toLowerCase(),
        });
        expect(normalizarIdPaginaNotion('a1b2c3d4-e5f6-7890-a1b2-c3d4e5f67890')).toEqual({
            ok: true,
            id: 'a1b2c3d4e5f67890a1b2c3d4e5f67890',
        });
    });

    test('rechaza lo que no termina en un ID', () => {
        expect(normalizarIdPaginaNotion('mi-pagina').ok).toBe(false);
    });
});
