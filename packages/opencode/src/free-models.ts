// The free models OpenCode gives with no login (its provider `opencode`, OpenCode Zen), and which of them
// may learn from what is sent to them. No field of a model says it: https://opencode.ai/docs/zen does,
// under Privacy and Free models, as read on 2027-01-02.

/** A model that costs nothing: OpenCode's own free ones, whose ids end so but for Big Pickle's, and OpenRouter's. */
export const isFree = (id: string): boolean => /[-:]free$|^opencode\/big-pickle$/.test(id)

/** The free models the docs say are not trained on what is sent to them. */
const NOT_TRAINED = ['opencode/deepseek-v4.1-flash-free', 'opencode/hy4-flash-free', 'opencode/muse-ember-1.1-free']

/** Whether a model's provider may use what is sent to it to improve the model: any free one of OpenCode's that the docs do not say otherwise of, so one that came out since too. */
export const mayTrain = (id: string): boolean => id.startsWith('opencode/') && isFree(id) && !NOT_TRAINED.includes(id)
