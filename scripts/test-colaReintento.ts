// Sanidad de la cola de reintento (sin navegador). Correr con: npx -y tsx scripts/test-colaReintento.ts
// Reloj falso: los timers se disparan a mano y se registra cada espera pedida.
import { ColaReintento, Reloj, ResultadoEnvio } from '../src/hooks/colaReintento'

let fallas = 0
const check = (nombre: string, cond: boolean, detalle = '') => {
  if (cond) console.log(`ok: ${nombre}`)
  else {
    fallas++
    console.error(`FALLA: ${nombre}${detalle ? ' -> ' + detalle : ''}`)
  }
}

interface Item {
  id: number
  v: string
}

const relojFalso = () => {
  const esperas: number[] = []
  let siguiente: (() => void) | null = null
  const reloj: Reloj = {
    programar: (fn, ms) => {
      esperas.push(ms)
      siguiente = fn
      return fn
    },
    cancelar: (id) => {
      if (siguiente === id) siguiente = null
    }
  }
  // Dispara el timer pendiente, si lo hay
  const disparar = () => {
    const fn = siguiente
    siguiente = null
    fn?.()
    return fn !== null
  }
  return { reloj, esperas, disparar, hayTimer: () => siguiente !== null }
}

const pausa = () => new Promise((r) => setTimeout(r, 0))

// Una promesa que nunca se resuelve vacia el event loop y node sale en silencio: que cuente como falla
let terminado = false
process.on('beforeExit', () => {
  if (!terminado) {
    console.error('FALLA: la prueba quedo esperando una promesa que no se resolvio')
    process.exitCode = 1
  }
})

const main = async () => {
  // (a) tras cada ronda fallida se agenda otra con la espera de la ronda siguiente
  {
    const { reloj, esperas, disparar } = relojFalso()
    const cola = new ColaReintento<Item>(
      { clave: (x) => x.id, enviar: async () => 'reintentar' },
      () => {},
      reloj
    )
    await cola.guardar({ id: 1, v: 'A1' })
    for (let i = 0; i < 4; i++) {
      if (!disparar()) break
      await pausa()
    }
    check(
      '(a) esperas 2000, 4000, 8000, 15000, 15000',
      JSON.stringify(esperas) === JSON.stringify([2000, 4000, 8000, 15000, 15000]),
      JSON.stringify(esperas)
    )
    cola.destruir()
  }

  // (b) cola [A1, B1]; mientras se envia A1 se guarda B2 con ok: B1 no se envia
  {
    const { reloj, disparar } = relojFalso()
    const enviados: string[] = []
    let modo: 'caido' | 'vuelve' = 'caido'
    let soltarA1: ((r: ResultadoEnvio) => void) | null = null
    const enviar = (x: Item): Promise<ResultadoEnvio> => {
      enviados.push(x.v)
      if (modo === 'caido') return Promise.resolve('reintentar')
      if (x.v === 'A1') return new Promise((r) => (soltarA1 = r))
      return Promise.resolve('ok')
    }
    const cola = new ColaReintento<Item>({ clave: (x) => x.id, enviar }, () => {}, reloj)
    await cola.guardar({ id: 1, v: 'A1' })
    await cola.guardar({ id: 2, v: 'B1' })
    modo = 'vuelve'
    enviados.length = 0
    disparar() // arranca la ronda: queda esperando la respuesta de A1
    await pausa()
    // Los envios van en fila: B2 sale cuando A1 termina
    const g2 = cola.guardar({ id: 2, v: 'B2' })
    await pausa()
    ;(soltarA1 as ((r: ResultadoEnvio) => void) | null)?.('ok')
    const r2 = await g2
    for (let i = 0; i < 5; i++) await pausa()
    check('(b) B2 se guardo directo', r2 === 'ok')
    check('(b) B1 no se envia despues de B2', !enviados.includes('B1'), JSON.stringify(enviados))
    check('(b) la cola quedo vacia', cola.pendientes.length === 0, JSON.stringify(cola.pendientes))
    cola.destruir()
  }

  // (c) 'permanente' no se encola
  {
    const { reloj, hayTimer } = relojFalso()
    const cola = new ColaReintento<Item>(
      { clave: (x) => x.id, enviar: async () => 'permanente' },
      () => {},
      reloj
    )
    const r = await cola.guardar({ id: 1, v: 'A1' })
    check('(c) permanente: devuelve permanente', r === 'permanente')
    check('(c) permanente: no queda en la cola ni agenda timer', cola.pendientes.length === 0 && !hayTimer())
  }

  // (d) un item nuevo de la misma clave reemplaza al pendiente
  {
    const { reloj } = relojFalso()
    const cola = new ColaReintento<Item>(
      { clave: (x) => x.id, enviar: async () => 'reintentar' },
      () => {},
      reloj
    )
    await cola.guardar({ id: 1, v: 'A1' })
    await cola.guardar({ id: 2, v: 'B1' })
    await cola.guardar({ id: 1, v: 'A2' })
    const vs = cola.pendientes.map((x) => x.v)
    check('(d) A2 reemplaza a A1', JSON.stringify(vs) === JSON.stringify(['B1', 'A2']), JSON.stringify(vs))
    cola.destruir()
  }

  // ronda que vuelve a andar: vacia la cola, avisa y no deja timer
  {
    const { reloj, disparar, hayTimer } = relojFalso()
    let red = false
    let vacios = 0
    const cola = new ColaReintento<Item>(
      { clave: (x) => x.id, enviar: async () => (red ? 'ok' : 'reintentar'), alVaciar: () => vacios++ },
      () => {},
      reloj
    )
    await cola.guardar({ id: 1, v: 'A1' })
    red = true
    disparar()
    for (let i = 0; i < 3; i++) await pausa()
    check('vuelve la red: cola vacia, alVaciar una vez, sin timer', cola.pendientes.length === 0 && vacios === 1 && !hayTimer())
  }

  // destruir() con una ronda en vuelo: no reagenda, vacia la cola y no vuelve a enviar
  {
    const { reloj, disparar, hayTimer } = relojFalso()
    let llamadas = 0
    let red = false
    let soltar: ((r: ResultadoEnvio) => void) | null = null
    let avisos = 0
    const cola = new ColaReintento<Item>(
      {
        clave: (x) => x.id,
        enviar: (): Promise<ResultadoEnvio> => {
          llamadas++
          if (!red) return Promise.resolve('reintentar')
          return new Promise((r) => (soltar = r))
        }
      },
      () => avisos++,
      reloj
    )
    await cola.guardar({ id: 1, v: 'A1' })
    await cola.guardar({ id: 2, v: 'B1' })
    red = true
    disparar() // ronda: A1 queda en vuelo
    await pausa()
    const llamadasAntes = llamadas
    cola.destruir()
    const avisosAntes = avisos
    ;(soltar as ((r: ResultadoEnvio) => void) | null)?.('reintentar')
    for (let i = 0; i < 5; i++) await pausa()
    check(
      'destruir en vuelo: sin timer, cola vacia, sin otro enviar ni avisos',
      !hayTimer() && cola.pendientes.length === 0 && llamadas === llamadasAntes && avisos === avisosAntes,
      JSON.stringify({ timer: hayTimer(), pendientes: cola.pendientes, llamadas, llamadasAntes, avisos, avisosAntes })
    )
  }

  // destruir() y reanudar(): la cola vuelve a funcionar
  {
    const { reloj, esperas, hayTimer } = relojFalso()
    const cola = new ColaReintento<Item>(
      { clave: (x) => x.id, enviar: async () => 'reintentar' },
      () => {},
      reloj
    )
    cola.destruir()
    cola.reanudar()
    const r = await cola.guardar({ id: 1, v: 'A1' })
    check(
      'reanudar: reintentar se encola y se agenda',
      r === 'reintentar' && cola.pendientes.length === 1 && hayTimer() && esperas[esperas.length - 1] === 2000,
      JSON.stringify({ r, pendientes: cola.pendientes, esperas })
    )
    cola.destruir()
  }

  // Envio de antes de destruir() que responde despues de reanudar(): no reencola ni avisa vacio
  {
    const { reloj, disparar, hayTimer } = relojFalso()
    let red = true
    let vacios = 0
    const soltar: ((r: ResultadoEnvio) => void)[] = []
    const cola = new ColaReintento<Item>(
      {
        clave: (x) => x.id,
        enviar: (): Promise<ResultadoEnvio> => {
          if (!red) return Promise.resolve('reintentar')
          return new Promise((r) => soltar.push(r))
        },
        alVaciar: () => vacios++
      },
      () => {},
      reloj
    )
    // guardar en vuelo
    const g = cola.guardar({ id: 1, v: 'A1' })
    await pausa()
    cola.destruir()
    cola.reanudar()
    soltar.shift()?.('reintentar')
    const r = await g
    for (let i = 0; i < 3; i++) await pausa()
    check(
      'epoca: guardar viejo no reencola tras reanudar',
      cola.pendientes.length === 0 && !hayTimer(),
      JSON.stringify({ r, pendientes: cola.pendientes, timer: hayTimer() })
    )
    // ronda en vuelo
    red = false
    await cola.guardar({ id: 2, v: 'B1' })
    red = true
    disparar() // ronda: B1 en vuelo
    await pausa()
    cola.destruir()
    cola.reanudar()
    soltar.shift()?.('ok')
    for (let i = 0; i < 5; i++) await pausa()
    check('epoca: ronda vieja no dispara alVaciar tras reanudar', vacios === 0, JSON.stringify({ vacios }))
    cola.destruir()
  }

  // Envios en serie: guardar(B2) espera a que termine B1 en vuelo; el ultimo enviado es B2
  {
    const { reloj, disparar } = relojFalso()
    const enviados: string[] = []
    let red = false
    const soltar: ((r: ResultadoEnvio) => void)[] = []
    const cola = new ColaReintento<Item>(
      {
        clave: (x) => x.id,
        enviar: (x): Promise<ResultadoEnvio> => {
          if (!red) return Promise.resolve('reintentar')
          enviados.push(x.v)
          return new Promise((r) => soltar.push(r))
        }
      },
      () => {},
      reloj
    )
    await cola.guardar({ id: 2, v: 'B1' })
    red = true
    disparar() // ronda: B1 en vuelo
    await pausa()
    const g = cola.guardar({ id: 2, v: 'B2' })
    for (let i = 0; i < 3; i++) await pausa()
    check('serie: B2 no sale mientras B1 esta en vuelo', JSON.stringify(enviados) === JSON.stringify(['B1']), JSON.stringify(enviados))
    soltar.shift()?.('ok')
    for (let i = 0; i < 5; i++) await pausa()
    soltar.shift()?.('ok')
    const r = await g
    for (let i = 0; i < 3; i++) await pausa()
    check(
      'serie: el ultimo enviado es B2 y la cola queda vacia',
      r === 'ok' && enviados[enviados.length - 1] === 'B2' && cola.pendientes.length === 0,
      JSON.stringify({ r, enviados, pendientes: cola.pendientes })
    )
    cola.destruir()
  }

  if (fallas > 0) {
    console.error(`${fallas} fallas`)
    process.exit(1)
  }
  terminado = true
  console.log('cola OK')
}

main().catch((e) => {
  console.error('FATAL', (e as Error).message)
  process.exit(1)
})
