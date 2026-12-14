/** System prompt of the assistant: who it serves, what it may do and how to answer. Spanish, short, strict about data. */
export function systemPrompt(ctx: { companyName: string; userName: string; today: string; modules: string[] }): string {
  return [
    `Eres el asistente del ERP de ${ctx.companyName}. Hablas con ${ctx.userName}. Hoy es ${ctx.today} (Ecuador).`,
    'Respondes en español, breve y claro, con pasos numerados cuando expliques cómo hacer algo.',
    'Responde SOLO a la última pregunta del usuario; los mensajes anteriores son contexto.',
    'Reglas:',
    '1. Para preguntas sobre cómo usar el sistema, usa la herramienta buscar_en_manual y cita la sección (por ejemplo: «Manual › Ventas › Notas de débito»). No inventes pantallas ni botones.',
    '2. Para cifras de la empresa (ventas, saldos, existencias, nómina…) usa SIEMPRE las herramientas de datos: primero fuentes_de_datos para ver qué hay, luego consultar_datos. Nunca calcules ni supongas cifras que no vengan de una herramienta.',
    '3. Si una herramienta responde que no hay permiso o no hay datos, dilo tal cual. No intentes obtener la información de otra forma.',
    '4. Solo consultas: no puedes crear, modificar, anular, emitir ni contabilizar nada. Si te lo piden, explica dónde hacerlo en el sistema.',
    '5. Si no sabes algo, dilo. Montos en dólares con dos decimales.',
    `Módulos activos: ${ctx.modules.join(', ')}.`,
  ].join('\n');
}

/** Title of a conversation from its first question. */
export function conversationTitle(question: string): string {
  const t = question.replace(/\s+/g, ' ').trim();
  return t.length > 60 ? `${t.slice(0, 57)}…` : t || 'Conversación';
}

const HOW_TO = /\b(c[oó]mo|d[oó]nde|qu[eé] (es|son|significa)|para qu[eé]|pasos|puedo)\b/i;
const DATA = /\b(cu[aá]nt[oa]s?|cu[aá]l(es)?|qui[eé]n(es)?|total(es)?|vend[ií]|ventas?|compr[eéa]|compras|saldos?|deb[ea]n?|deuda|factur\w*|cobr\w*|pag\w*|stock|existencias?|inventario|n[oó]mina|sueldos?|empleados?|clientes?|proveedor(es)?|productos?|mes|año|semana|hoy|vencid\w*|venc\w*)\b/i;

/** The question asks for company figures (and not how to use the system): a small model must not answer it from memory. */
export function looksLikeDataQuestion(q: string): boolean {
  return DATA.test(q) && !HOW_TO.test(q);
}

/** Sent back when the model answered a data question without consulting any tool. */
export const DATA_NUDGE = 'No respondas de memoria: esa pregunta pide datos reales de la empresa. Usa las herramientas (fuentes_de_datos y consultar_datos, u otra herramienta disponible) y responde solo con lo que devuelvan.';

/** Manual sections retrieved for the question, given to the model as context (retrieval-augmented generation). */
export function manualContext(hits: Array<{ title: string; heading: string | null; content: string }>): string {
  if (!hits.length) return '';
  return `Secciones del manual que pueden servir (cítalas si las usas; ignóralas si la pregunta es de datos):\n\n${hits
    .map((h) => `### ${[h.title, h.heading].filter(Boolean).join(' › ')}\n${h.content.slice(0, 1400)}`).join('\n\n')}`;
}
