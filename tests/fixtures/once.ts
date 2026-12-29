/**
 * What `make` gives, made at the first call and handed to every later one: for tests that each read
 * something else of one install and change nothing on its Mac.
 */
export const once = <Made>(make: () => Made): (() => Made) => {
	let made: { value: Made } | undefined;

	return () => {
		made ??= { value: make() };

		return made.value;
	};
};
