// Logica de la cola de reintento, sin React: la usa useColaReintento y la prueba
// scripts/test-colaReintento.ts. Imports relativos o ninguno: corre con tsx.

export type ResultadoEnvio = 'ok' | 'reintentar' | 'permanente'

// Backoff: 2s, 4s, 8s, y de ahi cada 15s
export const esperaReintento = (ronda: number) => Math.min(15000, 2000 * 2 ** ronda)

export interface OpcionesCola<T> {
  clave: (item: T) => number // un pendiente por clave; el nuevo reemplaza al viejo
  enviar: (item: T) => Promise<ResultadoEnvio>
  alVaciar?: () => void
}

// Reloj inyectable: la prueba controla los timers a mano
export interface Reloj {
  programar: (fn: () => void, ms: number) => unknown
  cancelar: (id: unknown) => void
}

const relojReal: Reloj = {
  programar: (fn, ms) => setTimeout(fn, ms),
  cancelar: (id) => clearTimeout(id as ReturnType<typeof setTimeout>)
}

// seq: version del item; un reintento viejo no puede quitar ni pisar uno mas nuevo
interface Encolado<T> {
  item: T
  clave: number
  seq: number
}

export class ColaReintento<T> {
  opciones: OpcionesCola<T>
  private cola: Encolado<T>[] = []
  private ronda = 0
  private seq = 0
  private enviando = false
  private timer: unknown = null
  // Levantada por destruir(): nada se encola, agenda, envia ni avisa
  private detenida = false
  // Sube en cada destruir(): lo que empezo antes no toca la cola de despues de reanudar()
  private epoca = 0
  // Ultimo seq emitido por clave: lo mas nuevo gana aunque todavia no haya respuesta
  private ultimoSeq = new Map<number, number>()
  // Envios en fila: nunca dos enviar a la vez, el orden de llegada es el de las llamadas
  private fila: Promise<unknown> = Promise.resolve()
  private alCambiar: (pendientes: T[], reintentando: boolean) => void
  private reloj: Reloj

  constructor(
    opciones: OpcionesCola<T>,
    alCambiar: (pendientes: T[], reintentando: boolean) => void,
    reloj: Reloj = relojReal
  ) {
    this.opciones = opciones
    this.alCambiar = alCambiar
    this.reloj = reloj
  }

  get pendientes(): T[] {
    return this.cola.map((x) => x.item)
  }

  // Envio en cuanto termina el que esta en vuelo; solo 'reintentar' encola, reemplazando la misma clave
  async guardar(item: T): Promise<ResultadoEnvio> {
    const epoca = this.epoca
    this.seq += 1
    const encolado: Encolado<T> = { item, clave: this.opciones.clave(item), seq: this.seq }
    this.ultimoSeq.set(encolado.clave, encolado.seq)
    const resultado = await this.enFila(() =>
      this.vencida(epoca) ? Promise.resolve<ResultadoEnvio>('permanente') : this.opciones.enviar(item)
    )
    if (this.vencida(epoca)) return resultado
    if (resultado === 'reintentar') {
      this.setCola([...this.cola.filter((x) => x.clave !== encolado.clave), encolado])
    } else if (resultado === 'ok') {
      // Lo nuevo ya llego: un pendiente viejo de la misma clave lo pisaria al reintentarse
      this.setCola(this.cola.filter((x) => !(x.clave === encolado.clave && x.seq < encolado.seq)))
    }
    return resultado
  }

  async procesar(): Promise<void> {
    if (this.detenida || this.enviando || this.cola.length === 0) return
    const epoca = this.epoca
    this.enviando = true
    this.avisar()
    try {
      let alguno = false
      for (const encolado of [...this.cola]) {
        // Se decide en su turno: reemplazado o superado por un guardar mas nuevo, no se manda
        const resultado = await this.enFila<ResultadoEnvio | 'omitido' | 'detenida'>(() => {
          if (this.vencida(epoca)) return Promise.resolve('detenida')
          return this.vigente(encolado) ? this.opciones.enviar(encolado.item) : Promise.resolve('omitido')
        })
        if (this.vencida(epoca) || resultado === 'detenida') break
        if (resultado === 'reintentar') {
          this.ronda += 1
          break
        }
        if (resultado !== 'omitido') alguno = true
        this.quitar(encolado)
      }
      if (alguno && !this.vencida(epoca)) {
        this.ronda = 0
        this.opciones.alVaciar?.()
      }
    } finally {
      this.enviando = false
      if (!this.detenida) {
        // Lo que quedo (red caida, 5xx) se vuelve a agendar con la espera de la ronda nueva
        this.reprogramar()
        this.avisar()
      }
    }
  }

  // Remontaje (StrictMode monta dos veces): la cola vuelve a funcionar
  reanudar() {
    this.detenida = false
    this.reprogramar()
    this.avisar()
  }

  // Al desmontar: descarta lo pendiente y apaga timers; un envio en vuelo termina sin efectos
  destruir() {
    this.detenida = true
    this.epoca += 1
    this.cancelarTimer()
    this.cola = []
    this.ronda = 0
  }

  private enFila<R>(fn: () => Promise<R>): Promise<R> {
    const envio = this.fila.then(fn)
    this.fila = envio.catch(() => undefined)
    return envio
  }

  private vencida(epoca: number) {
    return this.detenida || epoca !== this.epoca
  }

  private vigente(encolado: Encolado<T>) {
    return (
      this.cola.some((x) => x.clave === encolado.clave && x.seq === encolado.seq) &&
      (this.ultimoSeq.get(encolado.clave) ?? encolado.seq) === encolado.seq
    )
  }

  private quitar(encolado: Encolado<T>) {
    this.setCola(this.cola.filter((x) => !(x.clave === encolado.clave && x.seq === encolado.seq)))
  }

  private cancelarTimer() {
    if (this.timer !== null) this.reloj.cancelar(this.timer)
    this.timer = null
  }

  private setCola(cola: Encolado<T>[]) {
    if (this.detenida) return
    this.cola = cola
    this.reprogramar()
    this.avisar()
  }

  private reprogramar() {
    this.cancelarTimer()
    if (this.detenida) return
    if (this.cola.length === 0) {
      this.ronda = 0
      return
    }
    // Con una ronda en curso agenda su final, con la ronda ya actualizada
    if (this.enviando) return
    this.timer = this.reloj.programar(() => {
      this.timer = null
      void this.procesar()
    }, esperaReintento(this.ronda))
  }

  private avisar() {
    this.alCambiar(this.pendientes, this.enviando)
  }
}
