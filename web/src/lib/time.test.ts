import { expect, test } from 'vitest';
import { fromKyivInput, toKyivInput } from './time.ts';

test('київський час: зима, літо, переведення годинника', () => {
	expect(fromKyivInput('2027-01-16T12:00')).toBe('2027-01-16T10:00:00Z');
	expect(fromKyivInput('2027-07-16T12:00')).toBe('2027-07-16T09:00:00Z');
	// 28.03.2027 о 03:00 годинник переходить на 04:00
	expect(fromKyivInput('2027-03-28T02:30')).toBe('2027-03-28T00:30:00Z');
	expect(fromKyivInput('2027-03-28T04:30')).toBe('2027-03-28T01:30:00Z');
	expect(toKyivInput('2027-07-16T09:00:00Z')).toBe('2027-07-16T12:00');
	expect(fromKyivInput('')).toBe('');
});
