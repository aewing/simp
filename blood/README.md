# A native server for simp

**This is an experiment.** The server that simp comes with is the one to use,
unless you have measured that it is what holds you back.

`simp-front` is a small program written in [Blood](https://blood-lang.org). It
owns the sockets and speaks HTTP, and passes each request on to JavaScript, where
your routes run as they always do. A page that simp would keep, it sends again
without asking.

## Try it

It runs on Linux and macOS. Install Blood and Clang 16 or later, then build it:

```bash
cd blood
blood pkg fetch
blood build simp.front.main -o simp-front
```

In `index.js`, take `serve` from here:

```js
import { serve } from "./blood/serve.js";
import { createApp } from "./simp.js";
```

## What it gains

Requests each second, for the site in [`bench/apps/simp`](../bench/apps/simp):

|                  | Node 24 | with simp-front | Bun 1.4 | with simp-front |
| ---------------- | ------: | --------------: | ------: | --------------: |
| A page           |  11,821 |          20,471 |  17,827 |          21,968 |
| The same, zipped |   8,036 |          12,678 |  11,362 |          13,636 |
| JSON             |  28,036 |          50,246 |  49,551 |          54,804 |
| A kept page      |  33,439 |         140,629 |  57,272 |         146,390 |

These are medians of five rounds of 2 seconds with 50 connections, on a virtual
machine with four 2.1 GHz cores that also ran the load. Expect the ratios to
hold better than the numbers. simp-front is a second process, so part of the
gain is a second core. The same page from plain Node, written by hand, was
served 28,094 times.

[`bench/blood.js`](../bench/blood.js) measures it again.

## What is different

- It sends a kept page for at most a second before it asks again, so a change to
  a file can take that long to show.
- A request can have a body of up to 16 MB and headers of up to 16 KB. The body
  arrives whole before your route runs.
- A client that is silent for a minute is cut off, unless it is waiting for you.
- There is no HTTPS or HTTP/2. As with simp's own server, put a proxy in front.

`serve.js` takes the same tests as simp's own server, and `test.js` adds to them:

```bash
node --test blood/test.js
```
