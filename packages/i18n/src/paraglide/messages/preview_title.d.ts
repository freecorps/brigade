export type LocalizedString = import('../runtime.js').LocalizedString;
export type Preview_TitleInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Preview_TitleInputs */
/**
* | output |
* | --- |
* | "Preview escalation" |
*
* @param {Preview_TitleInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const preview_title: ((inputs?: Preview_TitleInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Preview_TitleInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
