// Compiled together with the selected backend's routeinventory/routes.go.
package main

import (
	"encoding/json"
	"go/ast"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

type handlerContract struct {
	Route
	StatusExpressions []string
	RequestTypes      []string
}

func main() {
	fset, files, err := ParsePackage(os.Args[1])
	if err != nil {
		panic(err)
	}
	functions := map[string]*ast.FuncDecl{}
	for _, file := range files {
		for _, decl := range file.Decls {
			if fn, ok := decl.(*ast.FuncDecl); ok {
				functions[fn.Name.Name] = fn
			}
		}
	}
	var result []handlerContract
	for _, route := range Routes(fset, files) {
		route.Position.Filename = filepath.Base(route.Position.Filename)
		c := handlerContract{Route: route}
		if fn := functions[strings.TrimPrefix(route.Handler, "s.")]; fn != nil {
			ast.Inspect(fn.Body, func(node ast.Node) bool {
				call, ok := node.(*ast.CallExpr)
				if !ok {
					return true
				}
				name, ok := call.Fun.(*ast.Ident)
				if !ok || len(call.Args) < 2 {
					return true
				}
				switch name.Name {
				case "writeJSON", "writeError", "writeAPIError":
					arg := call.Args[1]
					if v, ok := arg.(*ast.BasicLit); ok {
						c.StatusExpressions = append(c.StatusExpressions, v.Value)
					}
					if v, ok := arg.(*ast.SelectorExpr); ok {
						c.StatusExpressions = append(c.StatusExpressions, v.Sel.Name)
					}
				case "decodeJSON":
					if v, ok := call.Args[1].(*ast.UnaryExpr); ok {
						if id, ok := v.X.(*ast.Ident); ok && id.Obj != nil {
							if decl, ok := id.Obj.Decl.(*ast.ValueSpec); ok {
								if t, ok := decl.Type.(*ast.Ident); ok {
									c.RequestTypes = append(c.RequestTypes, t.Name)
								}
							}
						}
					}
				}
				return true
			})
		}
		sort.Strings(c.StatusExpressions)
		result = append(result, c)
	}
	if err := json.NewEncoder(os.Stdout).Encode(result); err != nil {
		panic(err)
	}
}
