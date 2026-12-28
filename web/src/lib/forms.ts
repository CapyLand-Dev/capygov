import type { SubmitFunction } from '$app/forms';

/** Не стирає введене, якщо сервер відмовив, і не дає надіслати двічі. */
export const keep: SubmitFunction = ({ submitter }) => {
	if (submitter instanceof HTMLButtonElement) submitter.disabled = true;
	return async ({ update, result }) => {
		await update({ reset: result.type === 'success' });
		if (submitter instanceof HTMLButtonElement) submitter.disabled = false;
	};
};
