import { IMinaRepository, IMineroRepository, IZonaRepository } from '../../ports/material/repository_port/mina.repository.interface';
import { IDuenoVolquetaRepository } from '../../ports/material/repository_port/volqueta.repository.interface';

export class CacheService {
    private static instance: CacheService;
    
    private minas: Map<number, any> = new Map();
    private mineros: Map<number, any> = new Map();
    private zonas: Map<number, any> = new Map();
    private duenosVolqueta: Map<number, any> = new Map();

    private isLoaded = false;
    private repos?: { mina: IMinaRepository; minero: IMineroRepository; zona: IZonaRepository; dueno: IDuenoVolquetaRepository };
    private reintento?: NodeJS.Timeout;
    private static readonly REINTENTO_MS = 30_000;

    private constructor() {}

    public static getInstance(): CacheService {
        if (!CacheService.instance) {
            CacheService.instance = new CacheService();
        }
        return CacheService.instance;
    }

    public async init(
        minaRepo: IMinaRepository,
        mineroRepo: IMineroRepository,
        zonaRepo: IZonaRepository,
        duenoRepo: IDuenoVolquetaRepository
    ): Promise<void> {
        this.repos = { mina: minaRepo, minero: mineroRepo, zona: zonaRepo, dueno: duenoRepo };
        // Arranque tolerante: si la BD no responde o los catálogos están vacíos, la API igual levanta y la caché
        // se vuelve a intentar sola cada 30 s hasta tener datos (ver recargar()). Antes un fallo aquí mataba el proceso.
        await this.recargar();
    }

    /** Carga (o recarga) los catálogos desde la BD. Nunca lanza: ante un error deja la caché como estaba y reintenta. */
    public async recargar(): Promise<boolean> {
        if (!this.repos) return false;
        console.log('[Cache] Cargando catálogos en memoria...');
        try {
            const [minas, mineros, zonas, duenos] = await Promise.all([
                this.repos.mina.list(), this.repos.minero.list(), this.repos.zona.list(), this.repos.dueno.list()
            ]);
            // Se arma todo antes de reemplazar: una carga a medias nunca deja la caché mezclada.
            this.minas = new Map(minas.map((r: any) => [r.id, r]));
            this.mineros = new Map(mineros.map((r: any) => [r.id, r]));
            this.zonas = new Map(zonas.map((r: any) => [r.id, r]));
            this.duenosVolqueta = new Map(duenos.map((r: any) => [r.id, r]));
            this.isLoaded = true;
            console.log(`[Cache] Catálogos cargados. Minas: ${this.minas.size}, Mineros: ${this.mineros.size}, Zonas: ${this.zonas.size}, Dueños: ${this.duenosVolqueta.size}`);
        } catch (error: any) {
            this.isLoaded = false;
            console.error('[Cache] No se pudieron cargar los catálogos (se reintenta solo):', error?.message ?? error);
        }
        this.programarReintento();
        return this.isLoaded;
    }

    /** Mientras no esté cargada o esté vacía (p. ej. tablas aún sin sembrar) vuelve a intentarlo; luego se detiene. */
    private programarReintento(): void {
        if (this.reintento) clearTimeout(this.reintento);
        this.reintento = undefined;
        const vacia = this.minas.size + this.mineros.size + this.zonas.size + this.duenosVolqueta.size === 0;
        if (this.isLoaded && !vacia) return;
        this.reintento = setTimeout(() => { void this.recargar(); }, CacheService.REINTENTO_MS);
        this.reintento.unref(); // no mantiene vivo el proceso
    }

    /** Estado para /health: sin datos sensibles, solo si hay catálogos y cuántos. */
    public estado() {
        return { cargada: this.isLoaded, minas: this.minas.size, mineros: this.mineros.size, zonas: this.zonas.size, duenos: this.duenosVolqueta.size };
    }

    // --- GETTERS ---
    public getMinas(): any[] { return Array.from(this.minas.values()); }
    public getMineros(): any[] { return Array.from(this.mineros.values()); }
    public getZonas(): any[] { return Array.from(this.zonas.values()); }
    public getDuenosVolqueta(): any[] { return Array.from(this.duenosVolqueta.values()); }

    public getCatalogos() {
        return {
            minas: this.getMinas(),
            mineros: this.getMineros(),
            zonas: this.getZonas(),
            duenos_volqueta: this.getDuenosVolqueta()
        };
    }

    // --- SETTERS / UPDATERS ---
    public addMina(mina: any): void {
        this.minas.set(mina.id, mina);
    }
    public updateMina(mina: any): void {
        if (this.minas.has(mina.id)) {
            this.minas.set(mina.id, { ...this.minas.get(mina.id), ...mina });
        }
    }
    public deleteMina(id: number): void {
        this.minas.delete(id);
    }

    public addMinero(minero: any): void {
        this.mineros.set(minero.id, minero);
    }
    public updateMinero(minero: any): void {
        if (this.mineros.has(minero.id)) {
            this.mineros.set(minero.id, { ...this.mineros.get(minero.id), ...minero });
        }
    }
    public deleteMinero(id: number): void {
        this.mineros.delete(id);
    }

    public addZona(zona: any): void {
        this.zonas.set(zona.id, zona);
    }
    public updateZona(zona: any): void {
        if (this.zonas.has(zona.id)) {
            this.zonas.set(zona.id, { ...this.zonas.get(zona.id), ...zona });
        }
    }
    public deleteZona(id: number): void {
        this.zonas.delete(id);
    }

    public addDueno(dueno: any): void {
        this.duenosVolqueta.set(dueno.id, dueno);
    }
    public updateDueno(dueno: any): void {
        if (this.duenosVolqueta.has(dueno.id)) {
            this.duenosVolqueta.set(dueno.id, { ...this.duenosVolqueta.get(dueno.id), ...dueno });
        }
    }
    public deleteDueno(id: number): void {
        this.duenosVolqueta.delete(id);
    }
}
