/**
 * Runs async tasks strictly one after another. A failing task does not block
 * the ones queued behind it.
 */
export class SerialQueue {
    #tail = Promise.resolve();

    /**
     * @template T
     * @param {() => Promise<T>|T} task
     * @returns {Promise<T>} settles with the task's own result
     */
    run(task) {
        const result = this.#tail.then(task);
        this.#tail = result.catch(() => {});
        return result;
    }
}
