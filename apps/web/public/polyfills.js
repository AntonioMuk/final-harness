/*
 * Standard-library polyfills for older Chromium kernels that still load the Web
 * client. Each shim installs only when the native member is absent, so modern
 * browsers keep their own implementations. This classic script runs from
 * index.html before any module script, covering the shell and every runtime
 * client plugin in the same realm.
 */
(function installPolyfills() {
  'use strict'

  function define(target, name, value) {
    if (typeof target[name] === 'function') return
    Object.defineProperty(target, name, { configurable: true, writable: true, value: value })
  }

  define(Promise, 'withResolvers', function withResolvers() {
    var resolve
    var reject
    var promise = new Promise(function (res, rej) {
      resolve = res
      reject = rej
    })
    return { promise: promise, resolve: resolve, reject: reject }
  })

  define(Promise, 'try', function promiseTry(fn) {
    var args = Array.prototype.slice.call(arguments, 1)
    return new Promise(function (resolve) {
      resolve(fn.apply(undefined, args))
    })
  })

  define(AbortSignal, 'any', function any(signals) {
    var list = Array.prototype.slice.call(signals)
    var index
    for (index = 0; index < list.length; index += 1) {
      if (list[index].aborted) {
        var aborted = new AbortController()
        aborted.abort(list[index].reason)
        return aborted.signal
      }
    }
    var controller = new AbortController()
    function cleanup() {
      for (var k = 0; k < list.length; k += 1) list[k].removeEventListener('abort', onAbort)
    }
    function onAbort(event) {
      var source = event.currentTarget
      controller.abort(source ? source.reason : undefined)
    }
    for (index = 0; index < list.length; index += 1) list[index].addEventListener('abort', onAbort)
    controller.signal.addEventListener('abort', cleanup)
    return controller.signal
  })

  define(AbortSignal, 'timeout', function timeout(milliseconds) {
    var controller = new AbortController()
    setTimeout(function () {
      var reason
      try {
        reason = new DOMException('signal timed out', 'TimeoutError')
      } catch (error) {
        reason = new Error('signal timed out')
        reason.name = 'TimeoutError'
      }
      controller.abort(reason)
    }, milliseconds)
    return controller.signal
  })

  define(Array.prototype, 'toReversed', function toReversed() {
    return this.slice().reverse()
  })

  define(Array.prototype, 'toSorted', function toSorted(compare) {
    return this.slice().sort(compare)
  })

  define(Array.prototype, 'toSpliced', function toSpliced() {
    var copy = this.slice()
    copy.splice.apply(copy, arguments)
    return copy
  })

  define(Array.prototype, 'with', function withAt(index, value) {
    var length = this.length
    var relative = Math.trunc(Number(index)) || 0
    var resolved = relative < 0 ? length + relative : relative
    if (resolved < 0 || resolved >= length) throw new RangeError('Invalid index')
    var copy = this.slice()
    copy[resolved] = value
    return copy
  })

  function isWellFormedString(input) {
    for (var i = 0; i < input.length; i += 1) {
      var code = input.charCodeAt(i)
      if (code >= 0xd800 && code <= 0xdbff) {
        var next = input.charCodeAt(i + 1)
        if (!(next >= 0xdc00 && next <= 0xdfff)) return false
        i += 1
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        return false
      }
    }
    return true
  }

  function toWellFormedString(input) {
    var out = ''
    for (var i = 0; i < input.length; i += 1) {
      var code = input.charCodeAt(i)
      if (code >= 0xd800 && code <= 0xdbff) {
        var next = input.charCodeAt(i + 1)
        if (next >= 0xdc00 && next <= 0xdfff) {
          out += input.charAt(i) + input.charAt(i + 1)
          i += 1
        } else {
          out += '\ufffd'
        }
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        out += '\ufffd'
      } else {
        out += input.charAt(i)
      }
    }
    return out
  }

  define(String.prototype, 'isWellFormed', function isWellFormed() {
    return isWellFormedString(String(this))
  })

  define(String.prototype, 'toWellFormed', function toWellFormed() {
    return toWellFormedString(String(this))
  })

  define(URL, 'canParse', function canParse(input, base) {
    try {
      new URL(input, base)
      return true
    } catch (error) {
      return false
    }
  })

  define(URL, 'parse', function parse(input, base) {
    try {
      return new URL(input, base)
    } catch (error) {
      return null
    }
  })

  define(RegExp, 'escape', function escape(input) {
    return String(input).replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replace(/^(\d)/, '\\x3$1')
  })

  define(AbortSignal.prototype, 'throwIfAborted', function throwIfAborted() {
    if (!this.aborted) return
    if ('reason' in this && this.reason !== undefined) throw this.reason
    var error
    try {
      error = new DOMException('signal is aborted without reason', 'AbortError')
    } catch (failure) {
      error = new Error('signal is aborted without reason')
      error.name = 'AbortError'
    }
    throw error
  })

  define(Array.prototype, 'at', function at(index) {
    var length = this.length
    var resolved = Math.trunc(Number(index)) || 0
    if (resolved < 0) resolved += length
    return resolved < 0 || resolved >= length ? undefined : this[resolved]
  })

  define(String.prototype, 'at', function at(index) {
    var input = String(this)
    var length = input.length
    var resolved = Math.trunc(Number(index)) || 0
    if (resolved < 0) resolved += length
    return resolved < 0 || resolved >= length ? undefined : input.charAt(resolved)
  })

  if (typeof Int8Array !== 'undefined') {
    var typedArrayPrototype = Object.getPrototypeOf(Int8Array.prototype)
    if (typedArrayPrototype !== null && typedArrayPrototype !== undefined) {
      define(typedArrayPrototype, 'at', function at(index) {
        var length = this.length
        var resolved = Math.trunc(Number(index)) || 0
        if (resolved < 0) resolved += length
        return resolved < 0 || resolved >= length ? undefined : this[resolved]
      })
    }
  }

  define(Array.prototype, 'findLast', function findLast(predicate, thisArg) {
    for (var index = this.length - 1; index >= 0; index -= 1) {
      var value = this[index]
      if (predicate.call(thisArg, value, index, this)) return value
    }
    return undefined
  })

  define(Array.prototype, 'findLastIndex', function findLastIndex(predicate, thisArg) {
    for (var index = this.length - 1; index >= 0; index -= 1) {
      if (predicate.call(thisArg, this[index], index, this)) return index
    }
    return -1
  })

  define(Object, 'hasOwn', function hasOwn(target, key) {
    return Object.prototype.hasOwnProperty.call(target, key)
  })

  define(String.prototype, 'replaceAll', function replaceAll(search, replacement) {
    var input = String(this)
    if (search instanceof RegExp) {
      if (!search.global) throw new TypeError('replaceAll must be called with a global RegExp')
      return input.replace(search, replacement)
    }
    var needle = String(search)
    if (typeof replacement === 'function') {
      var output = ''
      var start = 0
      var found = input.indexOf(needle, 0)
      while (found !== -1) {
        output += input.slice(start, found) + String(replacement(needle, found, input))
        start = found + needle.length
        found = input.indexOf(needle, start)
      }
      return output + input.slice(start)
    }
    return input.split(needle).join(String(replacement))
  })

  if (typeof AggregateError !== 'function') {
    var AggregateErrorShim = function AggregateError(errors, message) {
      var error = new Error(message === undefined ? '' : String(message))
      error.name = 'AggregateError'
      error.errors = Array.from(errors)
      Object.setPrototypeOf(error, AggregateErrorShim.prototype)
      return error
    }
    AggregateErrorShim.prototype = Object.create(Error.prototype)
    AggregateErrorShim.prototype.constructor = AggregateErrorShim
    define(globalThis, 'AggregateError', AggregateErrorShim)
  }

  define(Promise, 'any', function any(iterable) {
    return new Promise(function (resolve, reject) {
      var items = Array.from(iterable)
      var errors = new Array(items.length)
      var remaining = items.length
      function fail() {
        reject(new AggregateError(errors, 'All promises were rejected'))
      }
      if (remaining === 0) { fail(); return }
      for (var index = 0; index < items.length; index += 1) {
        (function (position) {
          Promise.resolve(items[position]).then(resolve, function (error) {
            errors[position] = error
            remaining -= 1
            if (remaining === 0) fail()
          })
        })(index)
      }
    })
  })

  define(globalThis, 'queueMicrotask', function queueMicrotask(callback) {
    Promise.resolve().then(callback)
  })

  define(globalThis, 'structuredClone', function structuredClone(value) {
    var seen = new Map()
    function clone(input) {
      if (input === null || typeof input !== 'object') return input
      if (seen.has(input)) return seen.get(input)
      if (input instanceof Date) return new Date(input.getTime())
      if (input instanceof RegExp) return new RegExp(input.source, input.flags)
      if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) return input.slice(0)
      if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(input)) {
        if (typeof DataView !== 'undefined' && input instanceof DataView) {
          return new DataView(input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength))
        }
        return new input.constructor(input)
      }
      if (input instanceof Map) {
        var map = new Map()
        seen.set(input, map)
        input.forEach(function (entryValue, entryKey) { map.set(clone(entryKey), clone(entryValue)) })
        return map
      }
      if (input instanceof Set) {
        var set = new Set()
        seen.set(input, set)
        input.forEach(function (entryValue) { set.add(clone(entryValue)) })
        return set
      }
      if (Array.isArray(input)) {
        var array = []
        seen.set(input, array)
        for (var item = 0; item < input.length; item += 1) array[item] = clone(input[item])
        return array
      }
      var copy = Object.create(Object.getPrototypeOf(input))
      seen.set(input, copy)
      Object.keys(input).forEach(function (key) { copy[key] = clone(input[key]) })
      return copy
    }
    return clone(value)
  })

  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    var randomUUID = function randomUUID() {
      var bytes = new Uint8Array(16)
      crypto.getRandomValues(bytes)
      bytes[6] = (bytes[6] & 0x0f) | 0x40
      bytes[8] = (bytes[8] & 0x3f) | 0x80
      var hex = []
      for (var byte = 0; byte < 16; byte += 1) hex.push((bytes[byte] + 0x100).toString(16).slice(1))
      return hex.slice(0, 4).join('') + '-' + hex.slice(4, 6).join('') + '-' + hex.slice(6, 8).join('')
        + '-' + hex.slice(8, 10).join('') + '-' + hex.slice(10).join('')
    }
    if (typeof crypto.randomUUID !== 'function') {
      var cryptoPrototype = typeof Crypto !== 'undefined' && Crypto.prototype !== undefined ? Crypto.prototype : crypto
      define(cryptoPrototype, 'randomUUID', randomUUID)
    }
  }

  if (typeof Symbol !== 'undefined') {
    if (typeof Symbol.dispose === 'undefined') define(Symbol, 'dispose', Symbol('Symbol.dispose'))
    if (typeof Symbol.asyncDispose === 'undefined') define(Symbol, 'asyncDispose', Symbol('Symbol.asyncDispose'))
  }

  define(Object, 'groupBy', function groupBy(items, callback) {
    var result = Object.create(null)
    var index = 0
    Array.from(items).forEach(function (item) {
      var key = callback(item, index++)
      if (Object.prototype.hasOwnProperty.call(result, key)) result[key].push(item)
      else result[key] = [item]
    })
    return result
  })

  define(Map, 'groupBy', function mapGroupBy(items, callback) {
    var result = new Map()
    var index = 0
    Array.from(items).forEach(function (item) {
      var key = callback(item, index++)
      if (result.has(key)) result.get(key).push(item)
      else result.set(key, [item])
    })
    return result
  })

  if (typeof Set !== 'undefined') {
    define(Set.prototype, 'union', function union(other) {
      var result = new Set(this)
      other.forEach(function (value) { result.add(value) })
      return result
    })
    define(Set.prototype, 'intersection', function intersection(other) {
      var source = new Set(other)
      var result = new Set()
      this.forEach(function (value) { if (source.has(value)) result.add(value) })
      return result
    })
    define(Set.prototype, 'difference', function difference(other) {
      var excluded = new Set(other)
      var result = new Set()
      this.forEach(function (value) { if (!excluded.has(value)) result.add(value) })
      return result
    })
    define(Set.prototype, 'symmetricDifference', function symmetricDifference(other) {
      var otherSet = new Set(other)
      var result = new Set()
      var self = this
      this.forEach(function (value) { if (!otherSet.has(value)) result.add(value) })
      otherSet.forEach(function (value) { if (!self.has(value)) result.add(value) })
      return result
    })
    define(Set.prototype, 'isSubsetOf', function isSubsetOf(other) {
      var target = new Set(other)
      var subset = true
      this.forEach(function (value) { if (!target.has(value)) subset = false })
      return subset
    })
    define(Set.prototype, 'isSupersetOf', function isSupersetOf(other) {
      var superset = true
      var self = this
      other.forEach(function (value) { if (!self.has(value)) superset = false })
      return superset
    })
    define(Set.prototype, 'isDisjointFrom', function isDisjointFrom(other) {
      var disjoint = true
      var self = this
      other.forEach(function (value) { if (self.has(value)) disjoint = false })
      return disjoint
    })
  }

  define(Array, 'fromAsync', function fromAsync(items, mapFn) {
    return (async function () {
      var output = []
      var index = 0
      for await (var item of items) {
        output.push(mapFn === undefined ? item : await mapFn(item, index++))
      }
      return output
    })()
  })

  define(Math, 'sumPrecise', function sumPrecise(items) {
    var list = Array.from(items)
    var sum = 0
    for (var index = 0; index < list.length; index += 1) sum += Number(list[index])
    return sum
  })

  if (typeof Response !== 'undefined') {
    define(Response.prototype, 'bytes', function bytes() {
      return this.arrayBuffer().then(function (buffer) { return new Uint8Array(buffer) })
    })
  }
  if (typeof Blob !== 'undefined') {
    define(Blob.prototype, 'bytes', function bytes() {
      return this.arrayBuffer().then(function (buffer) { return new Uint8Array(buffer) })
    })
  }

  if (typeof Uint8Array !== 'undefined') {
    var bytesToBase64 = function bytesToBase64(bytes) {
      var binary = ''
      for (var offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + 0x8000))
      }
      return btoa(binary)
    }
    var base64ToBytes = function base64ToBytes(text) {
      var binary = atob(String(text))
      var bytes = new Uint8Array(binary.length)
      for (var index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
      return bytes
    }
    var bytesToHex = function bytesToHex(bytes) {
      var out = ''
      for (var index = 0; index < bytes.length; index += 1) out += (bytes[index] + 0x100).toString(16).slice(1)
      return out
    }
    var hexToBytes = function hexToBytes(text) {
      var hex = String(text)
      if (hex.length % 2 !== 0) throw new SyntaxError('Invalid hex string length')
      var bytes = new Uint8Array(hex.length / 2)
      for (var index = 0; index < bytes.length; index += 1) {
        var pair = hex.slice(index * 2, index * 2 + 2)
        if (!/^[0-9a-fA-F]{2}$/.test(pair)) throw new SyntaxError('Invalid hex string')
        bytes[index] = parseInt(pair, 16)
      }
      return bytes
    }
    define(Uint8Array, 'fromBase64', function fromBase64(text) { return base64ToBytes(text) })
    define(Uint8Array.prototype, 'toBase64', function toBase64() { return bytesToBase64(this) })
    define(Uint8Array, 'fromHex', function fromHex(text) { return hexToBytes(text) })
    define(Uint8Array.prototype, 'toHex', function toHex() { return bytesToHex(this) })
  }

  function installUpsert(prototype, name, computed) {
    define(prototype, name, computed
      ? function getOrInsertComputed(key, callback) {
        if (this.has(key)) return this.get(key)
        var value = callback(key)
        this.set(key, value)
        return value
      }
      : function getOrInsert(key, value) {
        if (this.has(key)) return this.get(key)
        this.set(key, value)
        return value
      })
  }

  if (typeof Map !== 'undefined') {
    installUpsert(Map.prototype, 'getOrInsert', false)
    installUpsert(Map.prototype, 'getOrInsertComputed', true)
  }
  if (typeof WeakMap !== 'undefined') {
    installUpsert(WeakMap.prototype, 'getOrInsert', false)
    installUpsert(WeakMap.prototype, 'getOrInsertComputed', true)
  }

  if (typeof ReadableStream !== 'undefined' && typeof Symbol.asyncIterator === 'symbol') {
    define(ReadableStream.prototype, Symbol.asyncIterator, function values(options) {
      var reader = this.getReader()
      var preventCancel = options !== undefined && options !== null && options.preventCancel === true
      var iterator = {
        next: function () { return reader.read() },
        return: function (value) {
          var release = function () { reader.releaseLock() }
          if (preventCancel) { release(); return Promise.resolve({ done: true, value: value }) }
          return reader.cancel(value).then(function () {
            release()
            return { done: true, value: value }
          }, function (error) {
            release()
            throw error
          })
        },
      }
      iterator[Symbol.asyncIterator] = function () { return iterator }
      return iterator
    })
  }

  if (typeof Symbol !== 'undefined' && typeof Symbol.iterator === 'symbol') {
    var iteratorBasePrototype = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()))
      || Object.prototype
    var ensureIterator = function ensureIterator(source) {
      if (source !== null && typeof source === 'object' && typeof source.next === 'function') return source
      if (source !== null && typeof source === 'object' && typeof source[Symbol.iterator] === 'function') return source[Symbol.iterator]()
      throw new TypeError('Iterator helper called on a non-iterator')
    }
    var wrapIterator = function wrapIterator(next) {
      var iterator = Object.create(iteratorBasePrototype)
      iterator.next = next
      iterator[Symbol.iterator] = function () { return iterator }
      return iterator
    }
    var helpers = {
      map: function map(mapper, thisArg) {
        var source = ensureIterator(this)
        var index = 0
        return wrapIterator(function () {
          var step = source.next()
          if (step.done) return step
          return { done: false, value: mapper.call(thisArg, step.value, index++) }
        })
      },
      filter: function filter(predicate, thisArg) {
        var source = ensureIterator(this)
        var index = 0
        return wrapIterator(function () {
          while (true) {
            var step = source.next()
            if (step.done) return step
            var current = index++
            if (predicate.call(thisArg, step.value, current)) return { done: false, value: step.value }
          }
        })
      },
      take: function take(limit) {
        var source = ensureIterator(this)
        var remaining = Math.max(0, Math.floor(Number(limit)) || 0)
        return wrapIterator(function () {
          if (remaining <= 0) return { done: true, value: undefined }
          remaining -= 1
          return source.next()
        })
      },
      drop: function drop(limit) {
        var source = ensureIterator(this)
        var remaining = Math.max(0, Math.floor(Number(limit)) || 0)
        return wrapIterator(function () {
          while (remaining > 0) {
            remaining -= 1
            var skipped = source.next()
            if (skipped.done) return skipped
          }
          return source.next()
        })
      },
      flatMap: function flatMap(mapper, thisArg) {
        var source = ensureIterator(this)
        var inner = null
        var index = 0
        return wrapIterator(function () {
          while (true) {
            if (inner !== null) {
              var innerStep = inner.next()
              if (!innerStep.done) return { done: false, value: innerStep.value }
              inner = null
            }
            var step = source.next()
            if (step.done) return step
            inner = ensureIterator(mapper.call(thisArg, step.value, index++))
          }
        })
      },
      toArray: function toArray() {
        var source = ensureIterator(this)
        var out = []
        while (true) {
          var step = source.next()
          if (step.done) return out
          out.push(step.value)
        }
      },
      forEach: function forEach(callback, thisArg) {
        var source = ensureIterator(this)
        var index = 0
        while (true) {
          var step = source.next()
          if (step.done) return undefined
          callback.call(thisArg, step.value, index++)
        }
      },
      reduce: function reduce(reducer) {
        var source = ensureIterator(this)
        var hasInitial = arguments.length > 1
        var accumulator = hasInitial ? arguments[1] : undefined
        var index = 0
        while (true) {
          var step = source.next()
          if (step.done) {
            if (!hasInitial) throw new TypeError('Reduce of empty iterator with no initial value')
            return accumulator
          }
          if (!hasInitial) {
            accumulator = step.value
            hasInitial = true
          } else {
            accumulator = reducer(accumulator, step.value, index)
          }
          index += 1
        }
      },
      some: function some(predicate, thisArg) {
        var source = ensureIterator(this)
        var index = 0
        while (true) {
          var step = source.next()
          if (step.done) return false
          if (predicate.call(thisArg, step.value, index++)) return true
        }
      },
      every: function every(predicate, thisArg) {
        var source = ensureIterator(this)
        var index = 0
        while (true) {
          var step = source.next()
          if (step.done) return true
          if (!predicate.call(thisArg, step.value, index++)) return false
        }
      },
      find: function find(predicate, thisArg) {
        var source = ensureIterator(this)
        var index = 0
        while (true) {
          var step = source.next()
          if (step.done) return undefined
          if (predicate.call(thisArg, step.value, index++)) return step.value
        }
      },
    }
    var iteratorPrototypes = [
      Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())),
      Object.getPrototypeOf([][Symbol.iterator]()),
      Object.getPrototypeOf(new Map()[Symbol.iterator]()),
      Object.getPrototypeOf(new Set()[Symbol.iterator]()),
      Object.getPrototypeOf(''[Symbol.iterator]()),
    ]
    for (var protoIndex = 0; protoIndex < iteratorPrototypes.length; protoIndex += 1) {
      var iteratorPrototype = iteratorPrototypes[protoIndex]
      if (iteratorPrototype === null || iteratorPrototype === undefined) continue
      for (var helperName in helpers) {
        if (Object.prototype.hasOwnProperty.call(helpers, helperName)) {
          define(iteratorPrototype, helperName, helpers[helperName])
        }
      }
    }

    if (typeof globalThis.Iterator === 'undefined') {
      var IteratorShim = function Iterator() {
        throw new TypeError('Iterator is an abstract class')
      }
      IteratorShim.prototype = iteratorBasePrototype
      define(IteratorShim, 'from', function from(iterable) {
        if (iterable === null || iterable === undefined) throw new TypeError('Iterator.from requires an iterable')
        return ensureIterator(iterable)
      })
      define(globalThis, 'Iterator', IteratorShim)
    }
  }
})()
