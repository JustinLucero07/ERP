/** Default payslip (rol de pagos individual). Editable per company in Personalización → Plantillas (entity payroll.payslip). */
export const PAYSLIP_TEMPLATE = `<header class="head">
  <div><h1>{{company.legalName}}</h1><p>RUC {{company.taxId}}</p></div>
  <div class="doc"><h2>ROL DE PAGOS</h2><p class="num">{{record.runNumber}}</p><p>{{record.periodLabel}}</p></div>
</header>
<table class="info">
  <tr><th>Empleado</th><td>{{record.employeeName}}</td><th>Identificación</th><td>{{record.idNumber}}</td></tr>
  <tr><th>Cargo</th><td>{{default record.positionName "—"}}</td><th>Días trabajados</th><td>{{number record.daysWorked}}</td></tr>
  <tr><th>Sueldo</th><td>{{money record.salary}}</td><th>Fecha de pago</th><td>{{date record.payDate}}</td></tr>
</table>
<div class="cols">
  <table class="lines"><thead><tr><th>Ingresos</th><th class="r">Valor</th></tr></thead><tbody>
  {{#each record.earnings}}<tr><td>{{name}}</td><td class="r">{{money amount}}</td></tr>{{/each}}
  <tr class="total"><td>Total ingresos</td><td class="r">{{money record.totalEarnings}}</td></tr></tbody></table>
  <table class="lines"><thead><tr><th>Descuentos</th><th class="r">Valor</th></tr></thead><tbody>
  {{#each record.deductions}}<tr><td>{{name}}</td><td class="r">{{money amount}}</td></tr>{{/each}}
  <tr class="total"><td>Total descuentos</td><td class="r">{{money record.totalDeductions}}</td></tr></tbody></table>
</div>
<p class="net">NETO A RECIBIR: {{money record.net}}</p>
{{#if record.employer.length}}<p class="note">Aportes y provisiones a cargo del empleador: {{#each record.employer}}{{name}} {{money amount}}{{#unless @last}} · {{/unless}}{{/each}}</p>{{/if}}
<div class="sign"><div>Recibí conforme<br>{{record.employeeName}}</div><div>Talento humano</div></div>`;

export const PAYSLIP_CSS = `body{font-family:Helvetica,Arial,sans-serif;font-size:10pt;color:#1d2733}
.head{display:flex;justify-content:space-between;border-bottom:2px solid #0e5a6b;padding-bottom:6px;margin-bottom:10px}
h1{font-size:13pt;margin:0}h2{font-size:12pt;margin:0;color:#0e5a6b}.doc{text-align:right}.num{font-weight:bold;margin:2px 0}
table{border-collapse:collapse}.info{width:100%;margin-bottom:10px}.info th{text-align:left;color:#4a5868;font-weight:500;padding:3px 6px;width:18%}.info td{padding:3px 6px}
.cols{display:flex;gap:16px}.lines{flex:1;width:50%}.lines th{background:#e6f0f2;text-align:left;padding:4px 6px}.lines td{padding:3px 6px;border-bottom:1px solid #dce2e8}
.r{text-align:right}.total td{font-weight:bold;border-top:1px solid #1d2733}.net{font-size:13pt;font-weight:bold;text-align:right;margin:14px 0}
.note{font-size:8.5pt;color:#4a5868}.sign{display:flex;justify-content:space-around;margin-top:60px;text-align:center}.sign div{border-top:1px solid #1d2733;padding-top:4px;width:35%}`;
