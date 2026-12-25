/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{ state: NonNullable<unknown> }} Web_Update_StateInputs */



/**
* | state | output |
* | --- | --- |
* | "queued" | "Incident update queued in this tab. Waiting for the server." |
* | "temporary" | "Keep this tab open. Brigade could not save the update for a reload." |
* | "expired" | "A saved update expired. Check the timeline before posting again." |
* | "refused" | "A saved update was refused. Check the timeline and your access." |
* | * | "Server confirmed the saved update." |
*
* @param {Web_Update_StateInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export const web_update_state = /** @type {((inputs: Web_Update_StateInputs, options?: { locale?: "en" | "pt-BR" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Web_Update_StateInputs, { locale?: "en" | "pt-BR" }, {}>} */ ((i, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "pt-BR") {
		if (i?.state === "queued") return /** @type {LocalizedString} */ (`Atualização de incidente na fila desta aba. Aguardando o servidor.`);
		if (i?.state === "temporary") return /** @type {LocalizedString} */ (`Mantenha a aba aberta. O Brigade não conseguiu salvar a atualização para recarregar a página.`);
		if (i?.state === "expired") return /** @type {LocalizedString} */ (`Uma atualização salva expirou. Confira a linha do tempo antes de publicar de novo.`);
		if (i?.state === "refused") return /** @type {LocalizedString} */ (`Uma atualização salva foi recusada. Confira a linha do tempo e seu acesso.`);
		return /** @type {LocalizedString} */ (`O servidor confirmou a atualização salva.`)
	}
	{
		if (i?.state === "queued") return /** @type {LocalizedString} */ (`Incident update queued in this tab. Waiting for the server.`);
		if (i?.state === "temporary") return /** @type {LocalizedString} */ (`Keep this tab open. Brigade could not save the update for a reload.`);
		if (i?.state === "expired") return /** @type {LocalizedString} */ (`A saved update expired. Check the timeline before posting again.`);
		if (i?.state === "refused") return /** @type {LocalizedString} */ (`A saved update was refused. Check the timeline and your access.`);
		return /** @type {LocalizedString} */ (`Server confirmed the saved update.`)
	}
});