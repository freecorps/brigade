/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Preview_NoteInputs */



/**
* | output |
* | --- |
* | "Assumes an automated alert, current registrations and no acknowledgment or early delivery failure." |
*
* @param {Preview_NoteInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export const preview_note = /** @type {((inputs?: Preview_NoteInputs, options?: { locale?: "en" | "pt-BR" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Preview_NoteInputs, { locale?: "en" | "pt-BR" }, {}>} */ ((inputs = {}, options = {}) => {
	void inputs;
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "pt-BR") return /** @type {LocalizedString} */ ("Considera um alerta automático, os registros atuais e nenhum reconhecimento ou falha antecipada de entrega.")
	return /** @type {LocalizedString} */ ("Assumes an automated alert, current registrations and no acknowledgment or early delivery failure.")
});