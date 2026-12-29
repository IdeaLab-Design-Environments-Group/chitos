#include "parts/kicad/kicad.hpp"

#include <cstdlib>

namespace kicad {

namespace {

class reader {
public:
    explicit reader(std::string_view src) : src_{src} {}

    sexp document()
    {
        sexp e = expr();
        skip_ws();
        return e;
    }

private:
    std::string_view src_;
    std::size_t pos_{0};

    bool at_end() const { return pos_ >= src_.size(); }
    char peek() const { return at_end() ? '\0' : src_[pos_]; }

    static bool is_ws(char c) { return c == ' ' || c == '\t' || c == '\n' || c == '\r'; }

    void skip_ws()
    {
        while (!at_end() && is_ws(peek())) ++pos_;
    }

    sexp expr()
    {
        skip_ws();
        if (at_end()) throw parse_error{"unexpected end of input"};
        if (peek() == '(') return list();
        return peek() == '"' ? quoted_string() : bare_atom();
    }

    sexp list()
    {
        ++pos_;
        sexp_list items;
        for (;;) {
            skip_ws();
            if (at_end()) throw parse_error{"unterminated list"};
            if (peek() == ')') {
                ++pos_;
                return sexp{std::move(items)};
            }
            items.push_back(expr());
        }
    }

    sexp bare_atom()
    {
        std::string out;
        while (!at_end()) {
            const char c = peek();
            if (is_ws(c) || c == '(' || c == ')' || c == '"') break;
            ++pos_;
            if (c == '\\') {
                if (!at_end()) out += src_[pos_++];
            } else {
                out += c;
            }
        }
        return sexp{atom{std::move(out)}};
    }

    static char unescape(char c)
    {
        switch (c) {
        case 'r': return '\r';
        case 'n': return '\n';
        case 't': return '\t';
        case 'f': return '\f';
        case 'b': return '\b';
        default: return c;
        }
    }

    sexp quoted_string()
    {
        ++pos_;
        std::string out;
        for (;;) {
            if (at_end()) throw parse_error{"unterminated string literal"};
            const char c = src_[pos_++];
            if (c == '"') return sexp{quoted{std::move(out)}};
            if (c == '\\') {
                if (!at_end()) out += unescape(src_[pos_++]);
            } else {
                out += c;
            }
        }
    }
};

const sexp_list* as_list(const sexp& s) { return std::get_if<sexp_list>(&s.value); }

}  // namespace

sexp parse(std::string_view src) { return reader{src}.document(); }

std::string text(const sexp& s)
{
    if (const auto* a = std::get_if<atom>(&s.value)) return a->text;
    if (const auto* q = std::get_if<quoted>(&s.value)) return q->text;
    return "";
}

std::optional<double> parse_float(std::string_view s)
{
    std::string digits;
    for (const char c : s)
        if (c != '_') digits += c;
    if (digits.empty()) return std::nullopt;
    char* end = nullptr;
    const double v = std::strtod(digits.c_str(), &end);
    if (end != digits.c_str() + digits.size()) return std::nullopt;
    return v;
}

double num(const sexp& s) { return parse_float(text(s)).value_or(0.0); }

std::optional<sexp_list> child(const sexp_list& items, std::string_view name)
{
    for (const sexp& e : items) {
        const sexp_list* l = as_list(e);
        if (l != nullptr && !l->empty() && text(l->front()) == name) return *l;
    }
    return std::nullopt;
}

sexp_list named(const sexp_list& items, std::string_view name)
{
    auto found = child(items, name);
    if (!found) return {};
    found->erase(found->begin());
    return std::move(*found);
}

sexp_list top_items(const sexp& doc)
{
    const sexp_list* l = as_list(doc);
    return l != nullptr ? *l : sexp_list{};
}

}  // namespace kicad
