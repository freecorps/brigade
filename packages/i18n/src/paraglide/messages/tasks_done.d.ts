export type LocalizedString = import('../runtime.js').LocalizedString;
export type Tasks_DoneInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Tasks_DoneInputs */
/**
* | output |
* | --- |
* | "Mark done" |
*
* @param {Tasks_DoneInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const tasks_done: ((inputs?: Tasks_DoneInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Tasks_DoneInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
