export type LocalizedString = import('../runtime.js').LocalizedString;
export type Tasks_RecentInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Tasks_RecentInputs */
/**
* | output |
* | --- |
* | "Completed in the last 30 days" |
*
* @param {Tasks_RecentInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const tasks_recent: ((inputs?: Tasks_RecentInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Tasks_RecentInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
