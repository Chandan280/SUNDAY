const { exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const actionLogger = require('../logs/actionLogger');

const VENV_PYTHON = path.join(__dirname, '../math_env/bin/python3');

function toPythonStringLiteral(value) {
    return JSON.stringify(String(value ?? ''));
}

class MathTool {
    constructor() {
        this.name = 'mathTool';
        this.unitFactors = {
            mm: 0.001,
            millimeter: 0.001,
            millimeters: 0.001,
            cm: 0.01,
            centimeter: 0.01,
            centimeters: 0.01,
            m: 1,
            meter: 1,
            meters: 1,
            km: 1000,
            kilometer: 1000,
            kilometers: 1000,
            inch: 0.0254,
            inches: 0.0254,
            ft: 0.3048,
            foot: 0.3048,
            feet: 0.3048,
            yd: 0.9144,
            yard: 0.9144,
            yards: 0.9144,
            mile: 1609.344,
            miles: 1609.344,
            g: 0.001,
            gram: 0.001,
            grams: 0.001,
            kg: 1,
            kilogram: 1,
            kilograms: 1,
            lb: 0.45359237,
            lbs: 0.45359237,
            pound: 0.45359237,
            pounds: 0.45359237,
            oz: 0.028349523125,
            ounce: 0.028349523125,
            ounces: 0.028349523125,
            sec: 1,
            second: 1,
            seconds: 1,
            min: 60,
            minute: 60,
            minutes: 60,
            hr: 3600,
            hour: 3600,
            hours: 3600
        };
    }

    async runPythonScript(pythonScript) {
        const tempFile = path.join(os.tmpdir(), `math_script_${Date.now()}.py`);
        
        try {
            fs.writeFileSync(tempFile, pythonScript);
            
            return new Promise((resolve, reject) => {
                exec(`${VENV_PYTHON} ${tempFile}`, (error, stdout, stderr) => {
                    fs.unlinkSync(tempFile);
                    
                    if (error) {
                        resolve({
                            success: false,
                            error: error.message,
                            stderr
                        });
                    } else {
                        try {
                            const result = JSON.parse(stdout);
                            resolve(result);
                        } catch (e) {
                            resolve({
                                success: false,
                                error: 'Failed to parse Python output',
                                stdout
                            });
                        }
                    }
                });
            });
        } catch (e) {
            if (fs.existsSync(tempFile)) {
                fs.unlinkSync(tempFile);
            }
            return {
                success: false,
                error: e.message
            };
        }
    }

    async solve(expression, options = {}) {
        actionLogger.logAction('math_solve', { expression }, 'pending');

        const pythonScript = `
import sympy as sp
import json

try:
    expression = ${toPythonStringLiteral(expression)}
    
    # Parse the expression
    expr = sp.sympify(expression)
    
    # Calculate result
    result = sp.simplify(expr)
    result_str = str(result)
    
    # Get step-by-step explanation
    steps = []
    
    # Step 1: Show original expression
    steps.append(f"Original: {expression}")
    
    # Step 2: Show simplified form
    if str(expr) != result_str:
        steps.append(f"Simplified: {result_str}")
    
    # Step 3: If numeric, show decimal approximation
    try:
        numeric = float(result.evalf())
        if numeric != result:
            steps.append(f"Decimal: {numeric}")
    except:
        pass
    
    # Step 4: If equation, solve for variable
    if '=' in expression:
        left, right = expression.split('=')
        x = sp.symbols('x')
        eq = sp.Eq(sp.sympify(left), sp.sympify(right))
        solutions = sp.solve(eq, x)
        steps.append(f"Solutions: {solutions}")
    
    # Step 5: Show type of expression
    expr_type = type(expr).__name__
    steps.append(f"Type: {expr_type}")
    
    output = {
        "success": True,
        "result": result_str,
        "steps": steps
    }
    
    print(json.dumps(output))
    
except Exception as e:
    output = {
        "success": False,
        "error": str(e)
    }
    print(json.dumps(output))
`;

        const result = await this.runPythonScript(pythonScript);
        actionLogger.logAction('math_solve', { expression, success: result.success }, result.success ? 'success' : 'failed');
        return result;
    }

    async solveEquation(equation, variable = 'x') {
        actionLogger.logAction('math_solve_equation', { equation, variable }, 'pending');

        const pythonScript = `
import sympy as sp
import json

try:
    x = sp.symbols(${toPythonStringLiteral(variable)})
    equation = ${toPythonStringLiteral(equation)}
    
    # Parse equation (handle both "expr=0" and "left=right" formats)
    if '=' in equation:
        left, right = equation.split('=', 1)
        eq = sp.Eq(sp.sympify(left), sp.sympify(right))
    else:
        eq = sp.Eq(sp.sympify(equation), 0)
    
    solutions = sp.solve(eq, x)
    
    # Format solutions
    formatted_solutions = []
    for sol in solutions:
        try:
            sol_str = str(sol)
            sol_num = float(sol.evalf())
            formatted_solutions.append({
                "symbolic": sol_str,
                "numeric": sol_num
            })
        except:
            formatted_solutions.append({
                "symbolic": str(sol)
            })
    
    output = {
        "success": True,
        "solutions": formatted_solutions,
        "equation": equation
    }
    
    print(json.dumps(output))
    
except Exception as e:
    output = {
        "success": False,
        "error": str(e)
    }
    print(json.dumps(output))
`;

        const result = await this.runPythonScript(pythonScript);
        actionLogger.logAction('math_solve_equation', { equation, success: result.success }, result.success ? 'success' : 'failed');
        return result;
    }

    async calculate(expression) {
        actionLogger.logAction('math_calculate', { expression }, 'pending');

        const pythonScript = `
import sympy as sp
import json

try:
    expr = sp.sympify(${toPythonStringLiteral(expression)})
    result = expr.evalf()
    result_str = str(result)
    
    # Try to convert to float if possible
    try:
        result_float = float(result_str)
        output = {
            "success": True,
            "result": result_float,
            "symbolic": result_str
        }
    except:
        output = {
            "success": True,
            "result": result_str
        }
    
    print(json.dumps(output))
    
except Exception as e:
    output = {
        "success": False,
        "error": str(e)
    }
    print(json.dumps(output))
`;

        const result = await this.runPythonScript(pythonScript);
        actionLogger.logAction('math_calculate', { expression, success: result.success }, result.success ? 'success' : 'failed');
        return result;
    }

    convertTemperature(value, fromUnit, toUnit) {
        const from = String(fromUnit || '').toLowerCase();
        const to = String(toUnit || '').toLowerCase();
        let celsius;

        if (['c', 'celsius'].includes(from)) celsius = value;
        else if (['f', 'fahrenheit'].includes(from)) celsius = (value - 32) * 5 / 9;
        else if (['k', 'kelvin'].includes(from)) celsius = value - 273.15;
        else return null;

        if (['c', 'celsius'].includes(to)) return celsius;
        if (['f', 'fahrenheit'].includes(to)) return (celsius * 9 / 5) + 32;
        if (['k', 'kelvin'].includes(to)) return celsius + 273.15;
        return null;
    }

    convertUnits(value, fromUnit, toUnit) {
        const numeric = Number(value);
        const from = String(fromUnit || '').toLowerCase();
        const to = String(toUnit || '').toLowerCase();
        if (!Number.isFinite(numeric) || !from || !to) {
            return {
                success: false,
                error: 'value, fromUnit, and toUnit are required.'
            };
        }

        const temperature = this.convertTemperature(numeric, from, to);
        if (temperature != null) {
            return {
                success: true,
                result: Number(temperature.toFixed(6)),
                spoken: `${numeric} ${fromUnit} is ${Number(temperature.toFixed(3))} ${toUnit}.`
            };
        }

        const fromFactor = this.unitFactors[from];
        const toFactor = this.unitFactors[to];
        if (!fromFactor || !toFactor) {
            return {
                success: false,
                error: `Unsupported unit conversion: ${fromUnit} to ${toUnit}`
            };
        }

        const result = numeric * fromFactor / toFactor;
        return {
            success: true,
            result: Number(result.toFixed(8)),
            spoken: `${numeric} ${fromUnit} is ${Number(result.toFixed(4))} ${toUnit}.`
        };
    }

    percentage({ part, total, percent, value } = {}) {
        const numericPart = Number(part);
        const numericTotal = Number(total);
        const numericPercent = Number(percent);
        const numericValue = Number(value);

        if (Number.isFinite(numericPart) && Number.isFinite(numericTotal) && numericTotal !== 0) {
            const result = numericPart / numericTotal * 100;
            return {
                success: true,
                result: Number(result.toFixed(6)),
                spoken: `${part} out of ${total} is ${Number(result.toFixed(2))} percent.`
            };
        }

        if (Number.isFinite(numericPercent) && Number.isFinite(numericValue)) {
            const result = numericPercent / 100 * numericValue;
            return {
                success: true,
                result: Number(result.toFixed(6)),
                spoken: `${percent} percent of ${value} is ${Number(result.toFixed(4))}.`
            };
        }

        return {
            success: false,
            error: 'Provide either part and total, or percent and value.'
        };
    }

    async checkDependencies() {
        return new Promise((resolve) => {
            exec(`${VENV_PYTHON} -c "import sympy; print(sympy.__version__)"`, (error, stdout) => {
                if (error) {
                    resolve({
                        python: true,
                        sympy: false,
                        needsInstall: true
                    });
                } else {
                    resolve({
                        python: true,
                        sympy: true,
                        version: stdout.trim()
                    });
                }
            });
        });
    }

    async installSympy() {
        return new Promise((resolve, reject) => {
            actionLogger.logAction('math_install_sympy', {}, 'pending');
            
            exec(`${path.join(__dirname, '../math_env/bin/pip')} install sympy`, (error, stdout, stderr) => {
                if (error) {
                    actionLogger.logAction('math_install_sympy', {}, 'failed');
                    reject({
                        success: false,
                        error: error.message
                    });
                } else {
                    actionLogger.logAction('math_install_sympy', {}, 'success');
                    resolve({
                        success: true,
                        output: stdout
                    });
                }
            });
        });
    }
}

const mathTool = new MathTool();

module.exports = mathTool;
