export interface SerialQueue {
	run<T>(fn: () => Promise<T>): Promise<T>;
}

// Runs jobs strictly one at a time, in call order. A failed job rejects for its
// own caller only. Never call run() from inside a job of the same queue: the
// inner job would wait for the outer one forever.
export function createQueue(): SerialQueue {
	let tail: Promise<unknown> = Promise.resolve();
	return {
		run<T>(fn: () => Promise<T>): Promise<T> {
			const job = tail.then(fn);
			tail = job.catch(() => undefined);
			return job;
		},
	};
}

// JSON-RPC and library-export calls to Better BibTeX.
export const requestQueue = createQueue();

// The Zotero picker (CAYW) blocks until the user chooses an item. It has its own
// queue so that two pickers never overlap, while an open picker does not stall
// autocomplete or other plugins using the public API.
export const pickerQueue = createQueue();
