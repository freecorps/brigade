/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{ part: NonNullable<unknown>, percent: NonNullable<unknown>, date: NonNullable<unknown>, minutes: NonNullable<unknown> }} Status_UptimeInputs */



/**
* | part | output |
* | --- | --- |
* | "summary" | "{percent}% uptime in the last 90 days" |
* | "no_data" | "No uptime data yet" |
* | "legend" | "90-day calculation (UTC) · Gray means no coverage, green means up. Amber indicates degradation (under 1 h down), red an outage (at least 1 h). Blue marks mai..." |
* | "calculation" | "Only firing alerts count against monitored time. Pauses remove coverage. Maintenance and manual impact do not change the calculation." |
* | "legacy" | "Older days may include unrecorded pauses." |
* | "planned" | "Maintenance" |
* | "incomplete" | "Incomplete pause history" |
* | "day_up" | "{date}: no downtime" |
* | "day_degraded" | "{date}: {minutes} min of downtime" |
* | "day_down" | "{date}: down for {minutes} min" |
* | "day_none" | "{date}: no data" |
* | "start" | "90 days ago" |
* | "start_short" | "30 days ago" |
* | "percent" | "{percent}% uptime" |
* | "end" | "Today" |
* | * | "Uptime" |
*
* @param {Status_UptimeInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export const status_uptime = /** @type {((inputs: Status_UptimeInputs, options?: { locale?: "en" | "pt-BR" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Status_UptimeInputs, { locale?: "en" | "pt-BR" }, {}>} */ ((i, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "pt-BR") {
		if (i?.part === "summary") return /** @type {LocalizedString} */ (`${i?.percent}% de disponibilidade nos últimos 90 dias`);
		if (i?.part === "no_data") return /** @type {LocalizedString} */ (`Ainda sem dados de disponibilidade`);
		if (i?.part === "legend") return /** @type {LocalizedString} */ (`Cálculo dos 90 dias em UTC · Cinza indica falta de cobertura e verde, disponibilidade. Amarelo indica degradação (queda inferior a 1 h) e vermelho, indisponibilidade (1 h ou mais). Azul marca manutenção.`);
		if (i?.part === "calculation") return /** @type {LocalizedString} */ (`Só alertas ativos descontam tempo monitorado. Pausas retiram cobertura. Manutenção e impacto manual não alteram a conta.`);
		if (i?.part === "legacy") return /** @type {LocalizedString} */ (`Dias anteriores podem incluir pausas sem registro.`);
		if (i?.part === "planned") return /** @type {LocalizedString} */ (`Manutenção`);
		if (i?.part === "incomplete") return /** @type {LocalizedString} */ (`Histórico de pausas incompleto`);
		if (i?.part === "day_up") return /** @type {LocalizedString} */ (`${i?.date}: sem indisponibilidade`);
		if (i?.part === "day_degraded") return /** @type {LocalizedString} */ (`${i?.date}: ${i?.minutes} min de indisponibilidade`);
		if (i?.part === "day_down") return /** @type {LocalizedString} */ (`${i?.date}: fora do ar por ${i?.minutes} min`);
		if (i?.part === "day_none") return /** @type {LocalizedString} */ (`${i?.date}: sem dados`);
		if (i?.part === "start") return /** @type {LocalizedString} */ (`90 dias atrás`);
		if (i?.part === "start_short") return /** @type {LocalizedString} */ (`30 dias atrás`);
		if (i?.part === "percent") return /** @type {LocalizedString} */ (`${i?.percent}% de disponibilidade`);
		if (i?.part === "end") return /** @type {LocalizedString} */ (`Hoje`);
		return /** @type {LocalizedString} */ (`Disponibilidade`)
	}
	{
		if (i?.part === "summary") return /** @type {LocalizedString} */ (`${i?.percent}% uptime in the last 90 days`);
		if (i?.part === "no_data") return /** @type {LocalizedString} */ (`No uptime data yet`);
		if (i?.part === "legend") return /** @type {LocalizedString} */ (`90-day calculation (UTC) · Gray means no coverage, green means up. Amber indicates degradation (under 1 h down), red an outage (at least 1 h). Blue marks maintenance.`);
		if (i?.part === "calculation") return /** @type {LocalizedString} */ (`Only firing alerts count against monitored time. Pauses remove coverage. Maintenance and manual impact do not change the calculation.`);
		if (i?.part === "legacy") return /** @type {LocalizedString} */ (`Older days may include unrecorded pauses.`);
		if (i?.part === "planned") return /** @type {LocalizedString} */ (`Maintenance`);
		if (i?.part === "incomplete") return /** @type {LocalizedString} */ (`Incomplete pause history`);
		if (i?.part === "day_up") return /** @type {LocalizedString} */ (`${i?.date}: no downtime`);
		if (i?.part === "day_degraded") return /** @type {LocalizedString} */ (`${i?.date}: ${i?.minutes} min of downtime`);
		if (i?.part === "day_down") return /** @type {LocalizedString} */ (`${i?.date}: down for ${i?.minutes} min`);
		if (i?.part === "day_none") return /** @type {LocalizedString} */ (`${i?.date}: no data`);
		if (i?.part === "start") return /** @type {LocalizedString} */ (`90 days ago`);
		if (i?.part === "start_short") return /** @type {LocalizedString} */ (`30 days ago`);
		if (i?.part === "percent") return /** @type {LocalizedString} */ (`${i?.percent}% uptime`);
		if (i?.part === "end") return /** @type {LocalizedString} */ (`Today`);
		return /** @type {LocalizedString} */ (`Uptime`)
	}
});