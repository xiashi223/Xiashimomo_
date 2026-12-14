type Task = { priority: boolean; run: () => Promise<void> };
const queue: Task[] = [];
let running = false;

async function drain() {
    if (running) return;
    running = true;
    try {
        for (let task = queue.shift(); task; task = queue.shift()) await task.run();
    } finally {
        running = false;
    }
}

export function queueMomentsTask<T>(run: () => Promise<T>, priority = false): Promise<T> {
    return new Promise((resolve, reject) => {
        const task: Task = { priority, run: async () => {
            try { resolve(await run()); } catch (error) { reject(error); }
        } };
        const aheadOf = priority ? queue.findIndex(item => !item.priority) : -1;
        if (aheadOf < 0) queue.push(task);
        else queue.splice(aheadOf, 0, task);
        void drain();
    });
}
