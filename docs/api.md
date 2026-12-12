# fast-ulid API

A ULID starts with a ten-character Unix timestamp in milliseconds. Its last
16 characters encode 80 random bits. Both parts use Crockford Base32.
Generated IDs sort chronologically by timestamp.

## `ulid(options?)`

Returns a string. Each call reads `Date.now()` and uses a fresh ten-byte seed
from Web Crypto. Set `monotonic: true` to use a separate shared sequence
that increments the suffix when the clock stands still or goes backwards.

## `createUlid(options?)`

Returns a callable generator with its own state and the same options as
`ulid`. Use separate generators for independent sequences. Workers already
have separate module state.

Reuse the generator. On first use it allocates a random pool of 16,380 bytes
(1,638 seeds) in default mode or 4,090 bytes (409 seeds) in monotonic mode.
Importing the library and creating a generator consume no entropy.

### `generate.batch(count)`

Returns an array of strings. Choose a nonnegative integer that fits a JavaScript
array and available memory. Invalid array lengths throw `RangeError`.
Zero returns an empty array without reading the clock or random source.

A nonempty batch reads the clock once. Even a batch that takes several
milliseconds uses one timestamp. Default mode consumes one seed per ID.
Monotonic mode continues the same sequence as `generate()`, including
when the clock rolls back. Use individual calls when each ID needs its own
clock reading.

### Generation errors

Both entry points reject negative, fractional, non-finite or oversized
clock readings with `RangeError('ULID timestamp must be an integer between 0 and 2^48 - 1')`.
Web Crypto errors propagate without committing an unseeded timestamp.

If the monotonic suffix reaches its maximum, the next increment throws
`RangeError('ULID random component overflow')`. Calls keep throwing until
the clock moves past the last timestamp. A failed batch returns no partial
array. The generator does not reuse seeds or increments from the failed batch.

## `timestamp(id)`

Returns a number of milliseconds since the Unix epoch. The input must be a
26-character string. The first ten characters may mix uppercase and lowercase
and must encode a value from zero through `2 ** 48 - 1`. Invalid inputs throw
`Error('Invalid ULID')`. The decoder ignores the contents of the suffix.
