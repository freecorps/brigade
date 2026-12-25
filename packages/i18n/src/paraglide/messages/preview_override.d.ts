export type LocalizedString = import('../runtime.js').LocalizedString;
export type Preview_OverrideInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Preview_OverrideInputs */
/**
* | output |
* | --- |
* | "Override" |
*
* @param {Preview_OverrideInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const preview_override: ((inputs?: Preview_OverrideInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Preview_OverrideInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
