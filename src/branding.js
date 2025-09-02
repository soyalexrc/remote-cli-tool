const chalk = require('chalk');
const figlet = require('figlet');

class Branding {
    static showWelcome() {
        console.clear();

        // ASCII Art Logo - Replace with your company logo
        const logo = chalk.blue.bold(`
╔══════════════════════════════════════╗
║                                      ║
║       🏢 INTELISOFT PR               ║
║     IIS Deployment Tool              ║
║                                      ║
╚══════════════════════════════════════╝
    `);

        console.log(logo);
        console.log(chalk.gray('Version 1.0.0 | Ready for deployment\n'));
    }

    static showSuccess() {
        const successBanner = chalk.green.bold(`
╔══════════════════════════════════════╗
║             ✅ SUCCESS!               ║
║        Deployment Completed          ║
╚══════════════════════════════════════╝
    `);

        console.log(successBanner);
    }

    static showError(message) {
        const errorBanner = chalk.red.bold(`
╔══════════════════════════════════════╗
║             ❌ ERROR!                 ║
║        Deployment Failed             ║
╚══════════════════════════════════════╝
    `);

        console.log(errorBanner);
        console.log(chalk.red(message));
    }
}

module.exports = Branding;
