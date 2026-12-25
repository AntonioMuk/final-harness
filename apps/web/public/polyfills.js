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
})()
