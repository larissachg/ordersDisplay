'use client'

export type PestanaInventario = 'lista' | 'solicitudes' | 'porLlegar'

// Los stocks y cantidades del POS son float: 3 decimales y coma decimal.
export const fmtNum = (n: number) => String(Math.round(n * 1000) / 1000).replace('.', ',')

// Marcas diacriticas que deja NFD (U+0300 a U+036F), armadas sin caracteres invisibles
const DIACRITICOS = new RegExp(
  '[' + String.fromCharCode(0x300) + '-' + String.fromCharCode(0x36f) + ']',
  'g'
)

// Busqueda sin acentos ni mayusculas: "cafe" encuentra "CAFÉ"
export const normalizar = (texto: string) =>
  texto.normalize('NFD').replace(DIACRITICOS, '').toLowerCase()

// Barra de pestanas bajo el header; con una sola pestana visible no se dibuja.
export const PestanasInventario = ({
  activa,
  mostrarConteos,
  mostrarSolicitar,
  porLlegar,
  onCambiar
}: {
  activa: PestanaInventario
  mostrarConteos: boolean
  mostrarSolicitar: boolean
  porLlegar: number
  onCambiar: (pestana: PestanaInventario) => void
}) => {
  const pestanas: { id: PestanaInventario; texto: string }[] = [
    ...(mostrarConteos ? [{ id: 'lista' as const, texto: 'Conteos' }] : []),
    ...(mostrarSolicitar ? [{ id: 'solicitudes' as const, texto: 'Solicitar' }] : []),
    { id: 'porLlegar', texto: 'Por llegar' }
  ]
  if (pestanas.length < 2) return null

  return (
    <nav className='flex border-b border-[#dde0e3] bg-white'>
      {pestanas.map((p) => (
        <button
          key={p.id}
          onClick={() => onCambiar(p.id)}
          className={
            p.id === activa
              ? 'flex h-12 flex-1 items-center justify-center gap-1.5 border-b-[3px] border-[#626e78] text-[15px] font-bold text-[#2c3236]'
              : 'flex h-12 flex-1 items-center justify-center gap-1.5 border-b-[3px] border-transparent text-[15px] font-bold text-[#8b949b]'
          }
        >
          {p.texto}
          {p.id === 'porLlegar' && porLlegar > 0 && (
            <span className='min-w-[22px] rounded-full bg-[#eac568] px-1.5 py-0.5 text-xs font-bold tabular-nums text-[#2c3236]'>
              {porLlegar}
            </span>
          )}
        </button>
      ))}
    </nav>
  )
}
