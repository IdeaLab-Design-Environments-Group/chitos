#include "parts/kicad/kicad.hpp"

#include <algorithm>
#include <cstdlib>

namespace kicad {

namespace {

constexpr std::string_view blanks = " \t\n\r";

class reader {
public:
    explicit reader(std::string_view src) : src_{src} {}

    sexp expr()
    {
        skip_blanks();
        if (at_end()) throw parse_error{"unexpected end of input"};
        if (src_[pos_] == '(') return list();
        return src_[pos_] == '"' ? string() : atom();
    }

private:
    bool at_end() const { return pos_ >= src_.size(); }
    void skip_blanks() { pos_ = std::min(src_.find_first_not_of(blanks, pos_), src_.size()); }

    sexp list()
    {
        ++pos_;
        sexp out;
        for (;;) {
            skip_blanks();
            if (at_end()) throw parse_error{"unterminated list"};
            if (src_[pos_] == ')') {
                ++pos_;
                return out;
            }
            out.items.push_back(expr());
        }
    }

    sexp atom()
    {
        sexp out;
        while (!at_end() && blanks.find(src_[pos_]) == blanks.npos && std::string_view{"()\""}.find(src_[pos_]) == blanks.npos) {
            if (src_[pos_] == '\\' && ++pos_ >= src_.size()) break;
            out.text += src_[pos_++];
        }
        return out;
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

    sexp string()
    {
        ++pos_;
        sexp out;
        while (!at_end()) {
            const char c = src_[pos_++];
            if (c == '"') return out;
            if (c != '\\') out.text += c;
            else if (!at_end()) out.text += unescape(src_[pos_++]);
        }
        throw parse_error{"unterminated string literal"};
    }

    std::string_view src_;
    std::size_t pos_{0};
};

}  // namespace

sexp parse(std::string_view src) { return reader{src}.expr(); }

double num(const sexp& s)
{
    char* end = nullptr;
    const double v = std::strtod(s.text.c_str(), &end);
    return *end == '\0' ? v : 0.0;
}

const sexp& child(const sexp& list, std::string_view name)
{
    static const sexp none;
    for (const sexp& e : list.items)
        if (!e.items.empty() && e.items[0].text == name) return e;
    return none;
}

}  // namespace kicad
