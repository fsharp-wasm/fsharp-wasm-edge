module FastlyHello

// A Fastly Compute guest written in F#: it answers every request with a text. The hostcalls are the ones of Fastly's ABI
// (compute-at-edge.witx, as shipped with Viceroy 0.22.0): a witx result becomes a pointer the host writes to, and the function returns the status (0 is ok).

open Fable.Core

[<Import("init", "fastly_abi")>]
let abiInit (version: int64) : int = nativeOnly
[<Import("body_downstream_get", "fastly_http_req")>]
let bodyDownstreamGet (requestOut: int) (bodyOut: int) : int = nativeOnly
[<Import("new", "fastly_http_resp")>]
let respNew (respOut: int) : int = nativeOnly
[<Import("status_set", "fastly_http_resp")>]
let respStatusSet (resp: int) (status: int) : int = nativeOnly
[<Import("send_downstream", "fastly_http_resp")>]
let respSendDownstream (resp: int) (body: int) (streaming: int) : int = nativeOnly
[<Import("new", "fastly_http_body")>]
let bodyNew (bodyOut: int) : int = nativeOnly
[<Import("write", "fastly_http_body")>]
let bodyWrite (body: int) (buf: int) (len: int) (atEnd: int) (writtenOut: int) : int = nativeOnly

// the module's own linear memory: instructions of WebAssembly, no import
[<Import("i32.store8", "wasm:memory")>]
let storeByte (byteOffset: int) (value: int) : unit = nativeOnly
[<Import("i32.load", "wasm:memory")>]
let loadI32 (byteOffset: int) : int = nativeOnly

/// Where the handles are written by the host (four bytes each), and where the text is put.
let handles = 16
let text = 256

let reply (message: string) : int =
    let mutable status = abiInit 1L
    status <- status + respNew handles
    let resp = loadI32 handles
    status <- status + bodyNew (handles + 4)
    let body = loadI32 (handles + 4)
    for i in 0 .. message.Length - 1 do
        storeByte (text + i) (int message.[i])        // ASCII: the text of this guest is
    status <- status + bodyWrite body text message.Length 0 (handles + 8)
    status <- status + respStatusSet resp 200
    status + respSendDownstream resp body 0

/// The entry point Viceroy and Fastly call: the request is not looked at, the answer is the same text.
let _start () : unit =
    let status = reply "Hello from F# on Fastly Compute, as WebAssembly GC.\n"
    if status <> 0 then failwith "a hostcall failed"
