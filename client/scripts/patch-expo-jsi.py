from pathlib import Path

p = Path('node_modules/expo-modules-jsi/apple/Sources/ExpoModulesJSI/Runtime/Values/JavaScriptObject.swift')
s = p.read_text()
old = '''    try runtime._withUnsafeGuaranteedRef { runtime in
      try JavaScriptActor.assumeIsolated {
        try encode(JavaScriptValue.Slot(slot), runtime)
      }
    }'''
new = '''    let boxed = UncheckedSendable(slot)
    try runtime._withUnsafeGuaranteedRef { runtime in
      try JavaScriptActor.assumeIsolated {
        try encode(JavaScriptValue.Slot(boxed.value), runtime)
      }
    }'''
if old in s:
    p.write_text(s.replace(old, new))
    print('patched ExpoModulesJSI JavaScriptObject.swift')
else:
    print('ExpoModulesJSI patch site not found (already patched or changed upstream)')
