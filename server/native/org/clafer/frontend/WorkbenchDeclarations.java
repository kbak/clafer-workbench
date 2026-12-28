package org.clafer.frontend;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;
import org.clafer.ig.JsonGenerator;

/** Exports identities from the pinned frontend, without parsing display names. */
public final class WorkbenchDeclarations {
    private WorkbenchDeclarations() { }

    // [impl->req~matrix-rows~1]
    // [impl->req~result-schema~1]
    // [impl->req~session-declarations~1]
    public static void main(String[] args) throws Exception {
        if (args.length != 4) throw new IllegalArgumentException("Invalid declaration request");
        try {
            ModelFiles files = ModelFiles.read(args[0], List.of(), p -> Optional.empty(),
                    new ModelFiles.ImportOptions(List.of(args[1]), true, Optional.empty(), true));
            ToIr.Result model = ToIr.toIr(files, ToIr.LetMode.CAPTURE, resolved -> {
                try { Files.writeString(Path.of(args[2] + ".model"), ModelJson.generate(resolved, files, false)); }
                catch (java.io.IOException e) { throw new java.io.UncheckedIOException(e); }
            });
            if (!model.messages().isEmpty()) throw new IllegalArgumentException(String.join("\n", model.messages()));
            Files.writeString(Path.of(args[2] + ".temporal"), String.valueOf(model.model().options().traceLength().isPresent()));
            Files.writeString(Path.of(args[2] + ".trace-length"), model.model().options().traceLength().isPresent() ? String.valueOf(model.model().options().traceLength().getAsInt()) : "null");
            // [impl->req~temporal-controls~1]
            // Native Alloy translation can eliminate all mutable relations even
            // when the frontend classifies the source syntax as temporal.
            String alloyTemporal = "null";
            if (args[3].equals("alloy") || (args[3].equals("auto") && model.model().options().traceLength().isPresent())) {
                try {
                    var translation = org.clafer.alloy.AlloyGenerator.translate(model.model(),
                            model.scopes().orElseThrow().clafers(), model.model().options().traceLength().orElse(10),
                            org.clafer.alloy.AlloyGenerator.escapes(files.text()));
                    var session = new org.clafer.alloy.solve.AlloySession();
                    session.load(translation.code());
                    alloyTemporal = String.valueOf(session.isDynamic());
                } catch (Exception e) { /* Unsupported Alloy does not block another backend's metadata. */ }
            }
            Files.writeString(Path.of(args[2] + ".alloy-temporal"), alloyTemporal);
            Files.writeString(Path.of(args[2] + ".alloy-escapes"), String.valueOf(!org.clafer.alloy.AlloyGenerator.escapes(files.text()).isEmpty()));
            // [impl->req~assertion-checks~1]
            var sourceLines = org.clafer.alloy.solve.Constraints.text(files);
            // [impl->req~optimization-session~1]
            Set<String> objectiveIds = model.names().clafers().stream().map(Symbols.ClaferSymbol::uid).collect(Collectors.toSet());
            StringBuilder objectives = new StringBuilder("[");
            for (int index = 0; index < model.model().objectives().size(); index++) {
                var o = model.model().objectives().get(index);
                var location = files.position(o.span().line());
                var info = org.clafer.alloy.solve.Constraints.constraintInfoOf(files, sourceLines, o.span());
                if (index > 0) objectives.append(',');
                objectives.append("{\"index\":").append(index)
                    .append(",\"direction\":").append(quote(o.maximize() ? "max" : "min"))
                    .append(",\"source\":").append(quote(info.syntax()))
                    .append(",\"expression\":").append(quote(ExplicitPrinter.print(o.exp())))
                    .append(",\"projection\":").append(projection(o.exp(), objectiveIds, 0))
                    .append(",\"file\":").append(quote(location.path()))
                    .append(",\"line\":").append(location.line()).append('}');
            }
            Files.writeString(Path.of(args[2] + ".objectives"), objectives.append(']').toString());
            StringBuilder assertions = new StringBuilder("[");
            for (int index = 0; index < model.model().assertions().size(); index++) {
                var a = model.model().assertions().get(index);
                var location = files.position(a.span().line());
                var info = org.clafer.alloy.solve.Constraints.constraintInfoOf(files, sourceLines, a.span());
                if (index > 0) assertions.append(',');
                assertions.append("{\"index\":").append(index)
                    .append(",\"file\":").append(quote(location.path()))
                    .append(",\"line\":").append(location.line())
                    .append(",\"column\":").append(a.span().column())
                    .append(",\"endLine\":").append(location.line() + a.span().endLine() - a.span().line())
                    .append(",\"modelLine\":").append(a.span().line())
                    .append(",\"expression\":").append(quote(info.syntax()))
                    .append(",\"nativeLabel\":").append(quote(info.toString())).append('}');
            }
            Files.writeString(Path.of(args[2] + ".assertions"), assertions.append(']').toString());
            var clafers = model.names().clafers();
            var infos = JsonGenerator.infos(clafers);
            Set<String> ids = clafers.stream().map(Symbols.ClaferSymbol::uid).collect(Collectors.toSet());
            StringBuilder json = new StringBuilder("[");
            boolean first = true;
            for (var c : clafers) {
                if (!first) json.append(','); first = false;
                List<String> path = new ArrayList<>();
                for (var at = c; at != null; at = at.parent().orElse(null)) path.addFirst(at.name());
                json.append("{\"uid\":").append(WikiRenderer.quote(c.uid()))
                        .append(",\"path\":[").append(String.join(",", path.stream().map(WikiRenderer::quote).toList()))
                        .append("],\"abstract\":").append(c.isAbstract())
                        .append(",\"shape\":{\"parent\":").append(quote(c.parent().map(Symbols.ClaferSymbol::uid).orElse(null)))
                        .append(",\"super\":").append(quote(c.superClafer().map(Symbols.ClaferSymbol::uid).orElse(null)))
                        .append(",\"cardinality\":").append(interval(c.card()))
                        .append(",\"groupCardinality\":").append(group(c.groupCard()))
                        .append(",\"wireReference\":").append(quote(infos.get(c.uid()).reference()))
                        .append(",\"reference\":");
                if (c.reference().isEmpty()) json.append("null");
                else {
                    var r = c.reference().get();
                    json.append("{\"primitive\":").append(quote(r.primitive().orElse(null)))
                           .append(",\"set\":").append(r.isSet()).append(",\"targets\":[")
                           .append(String.join(",", c.referenceIds.stream().filter(ids::contains).distinct()
                                    .map(WikiRenderer::quote).toList())).append("]}");
                }
                json.append("}}");
            }
            Files.writeString(Path.of(args[2]), json.append(']').toString());
        } catch (Exception e) { System.err.println(e.getMessage()); System.exit(1); }
    }
    // [impl->req~objective-values~1]
    private static String normalizeDecimal(String text) {
        String normalized = text.startsWith("+") ? text.substring(1) : text;
        normalized = normalized.replaceFirst("^(-?)0+(?=\\d)", "$1");
        return normalized.replaceFirst("^(-?)\\.", "$10.");
    }
    private static String projection(Ir.Exp expression, Set<String> ids, int depth) {
        if (depth >= 512) return "{\"kind\":\"unavailable\",\"reason\":" + quote("This objective expression exceeds the supported nesting depth") + "}";
        if (expression instanceof Ir.IntLit n) return "{\"kind\":\"constant\",\"type\":\"int\",\"text\":" + quote(Long.toString(n.value())) + "}";
        if (expression instanceof Ir.DecimalLit n) return "{\"kind\":\"constant\",\"type\":\"decimal\",\"text\":" + quote(normalizeDecimal(n.text())) + "}";
        if (expression instanceof Ir.DoubleLit n) return "{\"kind\":\"constant\",\"type\":\"double\",\"text\":" + quote(n.text()) + "}";
        if (expression instanceof Ir.BitVecLit n) return "{\"kind\":\"constant\",\"type\":\"bv\",\"width\":" + n.width() + ",\"text\":" + quote(n.value().toString()) + "}";
        if (expression instanceof Ir.NameExp n && ids.contains(n.name())) return "{\"kind\":\"name\",\"uid\":" + quote(n.name()) + "}";
        if (expression instanceof Ir.NameExp n && n.name().equals("root")) return "{\"kind\":\"root\"}";
        if (expression instanceof Ir.NoClafer) return "{\"kind\":\"empty\"}";
        if (expression instanceof Ir.Join j && j.right() instanceof Ir.NameExp n && ids.contains(n.name()))
            return "{\"kind\":\"join\",\"left\":" + projection(j.left(), ids, depth + 1) + ",\"uid\":" + quote(n.name()) + "}";
        if (expression instanceof Ir.Dref r) return unary("reference", r.left(), ids, depth + 1);
        if (expression instanceof Ir.ParentOf r) return unary("parent", r.left(), ids, depth + 1);
        if (expression instanceof Ir.IfThenElse i)
            return "{\"kind\":\"conditional\",\"condition\":" + projection(i.condition(), ids, depth + 1)
                + ",\"then\":" + projection(i.then(), ids, depth + 1)
                + ",\"otherwise\":" + projection(i.otherwise(), ids, depth + 1) + "}";
        if (expression instanceof Ir.QuantifiedSet q) {
            String quant = switch (q.quantifier()) {
                case SOME -> "some";
                case NO -> "no";
                case LONE -> "lone";
                case ONE -> "one";
                default -> null;
            };
            if (quant != null)
                return "{\"kind\":\"quantify\",\"quantifier\":" + quote(quant) + ",\"argument\":" + projection(q.set(), ids, depth + 1) + "}";
        }
        if (expression instanceof Ir.Unary u) {
            String kind = switch (u.op()) {
                case CARD -> "cardinality";
                case SUM -> "sum";
                case PRODUCT -> "product";
                case MINUS -> "negate";
                case MIN -> "min";
                case MAX -> "max";
                case NOT -> "not";
                default -> null;
            };
            if (kind != null) return unary(kind, u.arg(), ids, depth + 1);
        }
        if (expression instanceof Ir.Binary b) {
            if (b.op() == Ir.BinaryOp.DECIMAL_MUL || b.op() == Ir.BinaryOp.DECIMAL_DIV)
                return "{\"kind\":\"unavailable\",\"reason\":" + quote("Fixed-point decimal multiplication and division depend on solver decimal scale; exact value unavailable") + "}";
            String kind = switch (b.op()) {
                case UNION -> "union";
                case DIFF -> "difference";
                case INTER -> "intersection";
                case ADD -> "add";
                case SUB -> "subtract";
                case MUL -> "multiply";
                case DIV -> "divide";
                case MOD -> "modulo";
                case AND -> "and";
                case OR -> "or";
                case IMPLIES -> "implies";
                case IFF -> "iff";
                case XOR -> "xor";
                case EQ -> "eq";
                case NE -> "ne";
                case IN -> "in";
                case NOT_IN -> "not-in";
                case LT -> "lt";
                case LE -> "le";
                case GT -> "gt";
                case GE -> "ge";
                default -> null;
            };
            if (kind != null)
                return "{\"kind\":" + quote(kind) + ",\"arguments\":[" + String.join(",", b.operands().stream().map(e -> projection(e, ids, depth + 1)).toList()) + "]}";
        }
        return "{\"kind\":\"unavailable\",\"reason\":" + quote("This expression needs an objective-value operator that is not yet available") + "}";
    }
    private static String unary(String kind, Ir.Exp expression, Set<String> ids, int depth) {
        return "{\"kind\":" + quote(kind) + ",\"argument\":" + projection(expression, ids, depth) + "}";
    }
    private static String quote(String value) { return value == null ? "null" : WikiRenderer.quote(value); }
    private static String group(Symbols.GroupCard value) {
        return "{\"min\":" + value.interval().low() + ",\"max\":" + value.interval().high()
                + ",\"keyword\":" + value.keyword() + "}";
    }
    private static String interval(Symbols.Interval value) {
        return "{\"min\":" + value.low() + ",\"max\":" + value.high() + "}";
    }
}
