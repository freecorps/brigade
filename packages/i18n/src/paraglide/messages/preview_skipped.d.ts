export type LocalizedString = import('../runtime.js').LocalizedString;
export type Preview_SkippedInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Preview_SkippedInputs */
/**
* | output |
* | --- |
* | "Skipped" |
*
* @param {Preview_SkippedInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const preview_skipped: ((inputs?: Preview_SkippedInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Preview_SkippedInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
