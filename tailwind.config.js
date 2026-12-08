module.exports = {
  content: ['./frontend/**/*.html'],
  corePlugins: { preflight: false }, // keep browser defaults so existing layouts don't shift
  theme: { extend: { colors: { kaban: { red: '#E0322E', orange: '#F5841F', gold: '#D4AF37', champ: '#F7E7B4', char: '#1c1c20', char2: '#2a2a30' } } } }
};
