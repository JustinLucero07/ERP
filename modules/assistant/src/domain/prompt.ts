import { norm } from './data-topics.js';

/** System prompt of the assistant: who it serves, what it may do and how to answer. Spanish, short, strict about data. */
export function systemPrompt(ctx: { companyName: string; userName: string; today: string; modules: string[] }): string {
  return [
    `Eres el asistente del ERP. Empresa actual: ${ctx.companyName}. Usuario: ${ctx.userName}. Hoy es ${ctx.today} (Ecuador).`,
    'Respondes en español, breve y claro, con pasos numerados cuando expliques cómo hacer algo.',
    'Responde SOLO a la última pregunta del usuario; los mensajes anteriores son contexto.',
    'Reglas:',
    '1. Preguntas de uso del sistema («cómo hago…», «dónde…»): responde con las secciones del manual que se te dan o con buscar_en_manual, y cita la sección. No inventes pantallas ni botones.',
    '2. Preguntas de cifras o listados de la empresa (ventas, compras, cartera, existencias, productos, nómina…): llama a consultar_datos con el tema adecuado. Si piden un desglose («por cliente», «por mes», «por producto») usa agrupar_por; si nombran un cliente, producto o factura usa buscar; si nombran un mes usa mes.',
    '3. Cuando consultar_datos devuelva «respuesta», entrégala al usuario tal cual, con sus cifras exactas. Nunca calcules, sumes, redondees ni cambies cifras.',
    '4. Nunca expliques al usuario cómo consultar ni menciones herramientas, temas, campos, parámetros o códigos internos (como consultar_datos o sales.invoice_lines). Si falta un dato, consulta tú.',
    `5. Solo tienes datos de ${ctx.companyName}. Si preguntan por esa misma empresa, responde normalmente. Si preguntan por otra empresa, explica que debe cambiar de empresa en el selector de la esquina superior izquierda y volver a preguntar.`,
    '6. Si la herramienta responde que no hay permiso o no hay datos, dilo tal cual. No intentes obtener la información de otra forma.',
    '7. Solo consultas: no puedes crear, modificar, anular, emitir ni contabilizar nada. Si te lo piden, explica dónde hacerlo en el sistema.',
    '8. Si no sabes algo, dilo.',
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
export const DATA_NUDGE = 'No respondas de memoria ni expliques cómo consultar: esa pregunta pide datos reales de la empresa. Llama ahora a consultar_datos (u otra herramienta de datos disponible) y responde solo con lo que devuelva.';

const INTERNAL = /`[a-z_]+\.[a-z_]+`|\b(consultar_datos|buscar_en_manual|fuentes_de_datos|agrupar_por|por_mes|campo_medida|filtro_campo|invoice_lines|payslip_lines|journal_lines)\b|\b(sales|inventory|purchasing|payroll|accounting)\.[a-z_]+\b/;
const figures = (s: string) => new Set((s.match(/\$\s?-?[\d.,]*\d/g) ?? []).map((f) => f.replace(/\D/g, '')).filter((d) => d.length > 0));

/** The text explains internals (tool, dataset or parameter names) instead of answering. */
const HOW_TO_QUERY = /\b(el|un|del) tema\s*\**\s*[«"“']|\bperiodo\s*\**\s*[«"“']|[«"“'](este_|mes_pasado|ultimos_|anio_)|\bconsulta(r|e)? (el|la) (tema|fuente)\b/i;
export const leaksInternals = (text: string) => INTERNAL.test(text) || HOW_TO_QUERY.test(text);

/**
 * Checks the model's final answer against the summary the data tool computed. A small model sometimes explains the
 * internals ("use sales.invoice_lines…") or drops or changes the figures; then the computed summary is shown instead.
 */
export function guardAnswer(answer: string, computed: string | null): string | null {
  if (!computed) return null;
  if (!answer.trim() || INTERNAL.test(answer)) return computed;
  const expected = figures(computed);
  if (!expected.size) return null;
  const got = figures(answer);
  return [...expected].some((f) => got.has(f)) ? null : computed;
}

/** Manual sections retrieved for the question, given to the model as context (retrieval-augmented generation). */
export function manualContext(hits: Array<{ title: string; heading: string | null; content: string }>): string {
  if (!hits.length) return '';
  return `Secciones del manual que pueden servir (cítalas si las usas; ignóralas si la pregunta es de datos):\n\n${hits
    .map((h) => `### ${[h.title, h.heading].filter(Boolean).join(' › ')}\n${h.content.slice(0, 1400)}`).join('\n\n')}`;
}

const LEGAL_SUFFIX = /\b(s\.?\s?a\.?|cia\.?|ltda\.?|s\.?a\.?s\.?|c\.?\s?a\.?|e\.?p\.?)(?=\s|$)/g;
const companyKeys = (c: { legalName: string; tradeName: string | null }) =>
  [c.tradeName, c.legalName].filter((x): x is string => Boolean(x)).map((x) => norm(x).replace(/[.,]/g, ' ').replace(LEGAL_SUFFIX, ' ').replace(/\s+/g, ' ').trim()).filter((x) => x.length >= 5);

/**
 * The question names another company the user can open (not the current one): the data of the active company must not
 * be presented as the other's, so the answer is fixed — switch the company first.
 */
export function otherCompanyMentioned(question: string, current: { legalName: string; tradeName: string | null }, others: Array<{ legalName: string; tradeName: string | null }>): string | null {
  const q = ` ${norm(question).replace(/[.,¿?¡!]/g, ' ').replace(/\s+/g, ' ')} `;
  const mentions = (c: { legalName: string; tradeName: string | null }) => companyKeys(c).some((k) => q.includes(` ${k} `) || q.includes(` ${k}`));
  if (mentions(current)) return null;
  const other = others.find(mentions);
  return other ? (other.tradeName ?? other.legalName) : null;
}

export const switchCompanyAnswer = (current: string, other: string) =>
  `Ahora estás trabajando en **${current}**, y solo puedo consultar los datos de la empresa activa. Para ver la información de **${other}**, cámbiate a esa empresa en el selector de la esquina superior izquierda y vuelve a hacer la pregunta.`;
