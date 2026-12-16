/**
 * Puerto hacia los archivos del repositorio que escribe `init`.
 */

/** Archivos del repositorio, por ruta relativa a su raíz (con `/`). */
export interface ArchivosRepositorio {
    existe(rutaRelativa: string): boolean;
    /** Escribe el archivo creando sus carpetas. */
    escribir(rutaRelativa: string, contenido: string): void;
}
