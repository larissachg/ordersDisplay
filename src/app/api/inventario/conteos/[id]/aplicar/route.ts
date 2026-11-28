import { NextResponse } from 'next/server'
import { autenticar } from '@/actions/inventario/authRoute'
import { aplicarConteo } from '@/actions/inventario/aplicarConteo'
import { generarSolicitudesDesdeConteo } from '@/actions/inventario/ordenes/generarSolicitudes'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const conteoId = parseInt(id, 10)
    if (!Number.isInteger(conteoId) || conteoId <= 0) {
      return NextResponse.json({ error: 'id inválido' }, { status: 400 })
    }
    const { pin } = await request.json()
    const auth = await autenticar(pin)
    if ('error' in auth) return auth.error
    const resultado = await aplicarConteo(conteoId, auth.sesion)
    if (!resultado.ok) return NextResponse.json({ error: resultado.mensaje }, { status: 409 })
    // El ajuste ya esta aplicado: lo que pase al generar la solicitud no cambia la respuesta
    let solicitudes = 0
    let solicitudesError = false
    if (resultado.ajusteId !== null) {
      try {
        solicitudes = (await generarSolicitudesDesdeConteo(conteoId, resultado.ajusteId)).generadas
      } catch (error) {
        solicitudesError = true
        console.error('Error al generar la solicitud desde el conteo:', error)
      }
    }
    return NextResponse.json(
      { message: resultado.mensaje, ajusteId: resultado.ajusteId, solicitudes, solicitudesError },
      { status: 200 }
    )
  } catch (error) {
    console.error('Error al aplicar conteo:', error)
    return NextResponse.json({ error: 'Error al aplicar el conteo' }, { status: 500 })
  }
}
