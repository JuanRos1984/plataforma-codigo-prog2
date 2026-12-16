using System.Reflection;
using System.Runtime.InteropServices.JavaScript;
using System.Text;
using System.Text.Json;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;

public static partial class Host
{
    static readonly List<MetadataReference> Refs = new();
    static byte[]? _lastAssembly;
    static int _counter;
    const string GlobalUsings = "global using System;\nglobal using System.IO;\nglobal using System.Collections.Generic;\nglobal using System.Linq;\nglobal using System.Threading;\nglobal using System.Threading.Tasks;\n";

    [JSImport("emitOut", "worker.js")]
    internal static partial void EmitOut(string text, bool isError);

    [JSImport("readLine", "worker.js")]
    internal static partial string? ReadLineJs();

    [JSExport]
    internal static async Task<int> Init(string baseUrl, string[] names)
    {
        using var http = new HttpClient();
        foreach (var n in names)
        {
            try
            {
                var bytes = await http.GetByteArrayAsync(baseUrl + n + ".dll");
                Refs.Add(MetadataReference.CreateFromImage(bytes));
            }
            catch { /* ensamblado ausente: se omite */ }
        }
        return Refs.Count;
    }

    // filesJson: [{"name":"Program.cs","text":"..."}]  ->  {"ok":bool,"diagnostics":[...]}
    [JSExport]
    internal static string Compile(string filesJson)
    {
        var files = JsonSerializer.Deserialize<List<SourceFile>>(filesJson)!;
        var parse = new CSharpParseOptions(LanguageVersion.Latest);
        var trees = files.Select(f => CSharpSyntaxTree.ParseText(f.text, parse, path: f.name)).ToList();
        // Usings implícitos como en un proyecto de consola de .NET 10 (ImplicitUsings=enable)
        trees.Add(CSharpSyntaxTree.ParseText(GlobalUsings, parse, path: "GlobalUsings.g.cs"));
        var opts = new CSharpCompilationOptions(OutputKind.ConsoleApplication,
            nullableContextOptions: NullableContextOptions.Enable,
            optimizationLevel: OptimizationLevel.Debug);
        var comp = CSharpCompilation.Create("App" + (++_counter), trees, Refs, opts);
        using var ms = new MemoryStream();
        var result = comp.Emit(ms);
        var diags = result.Diagnostics
            .Where(d => d.Severity >= DiagnosticSeverity.Warning)
            .Select(d => d.ToString()).ToList();
        _lastAssembly = result.Success ? ms.ToArray() : null;
        return JsonSerializer.Serialize(new { ok = result.Success, diagnostics = diags });
    }

    [JSExport]
    internal static async Task<string> Run()
    {
        if (_lastAssembly is null) return "No hay ensamblado compilado.";
        Console.SetOut(new JsWriter(false));
        Console.SetError(new JsWriter(true));
        Console.SetIn(new JsReader());
        try
        {
            var asm = Assembly.Load(_lastAssembly);
            var ep = asm.EntryPoint ?? throw new InvalidOperationException("Sin punto de entrada.");
            // Con "await" el compilador genera un <Main> sincrónico que bloquea (imposible en WASM de un hilo):
            // se invoca el método asíncrono real ("<Main>$" en top-level, "Main" si es explícito).
            if (ep.Name == "<Main>")
            {
                const BindingFlags all = BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic;
                ep = ep.DeclaringType!.GetMethod("<Main>$", all) ?? ep.DeclaringType!.GetMethod("Main", all) ?? ep;
            }
            var args = ep.GetParameters().Length == 0 ? null : new object[] { Array.Empty<string>() };
            var r = ep.Invoke(null, args);
            if (r is Task t) await t;
            return "";
        }
        catch (TargetInvocationException e) { return e.InnerException?.ToString() ?? e.ToString(); }
        catch (Exception e) { return e.ToString(); }
    }

    record SourceFile(string name, string text);

    sealed class JsWriter(bool err) : TextWriter
    {
        public override Encoding Encoding => Encoding.UTF8;
        public override void Write(char value) => EmitOut(value.ToString(), err);
        public override void Write(string? value) { if (!string.IsNullOrEmpty(value)) EmitOut(value, err); }
        public override void Write(char[] buffer, int index, int count) => EmitOut(new string(buffer, index, count), err);
    }

    sealed class JsReader : TextReader
    {
        public override string? ReadLine() => ReadLineJs();
        public override int Peek() => -1;
        public override int Read() => -1;
    }
}
