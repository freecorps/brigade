/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Evidence_NoteInputs */



/**
* | output |
* | --- |
* | "Times show the earliest recorded sends and receipt for this response cycle. The acknowledgment channel is unknown." |
*
* @param {Evidence_NoteInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export const evidence_note = /** @type {((inputs?: Evidence_NoteInputs, options?: { locale?: "en" | "pt-BR" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Evidence_NoteInputs, { locale?: "en" | "pt-BR" }, {}>} */ ((inputs = {}, options = {}) => {
	void inputs;
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "pt-BR") return /** @type {LocalizedString} */ ("Horários dos primeiros envios e recebimento registrados neste ciclo. O canal do reconhecimento é desconhecido.")
	return /** @type {LocalizedString} */ ("Times show the earliest recorded sends and receipt for this response cycle. The acknowledgment channel is unknown.")
});