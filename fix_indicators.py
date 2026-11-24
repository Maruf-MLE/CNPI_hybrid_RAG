with open(r'G:\CNPI_Hybrid_RAG\Cnpi_RAG\nodes\sql_retrieve_support_check.py', 'r', encoding='utf-8') as f:
    lines = f.readlines()

# Insert after line index 241 (line 242 in 1-based)
lines.insert(241, '        "উল্লেখ নেই",\n')

with open(r'G:\CNPI_Hybrid_RAG\Cnpi_RAG\nodes\sql_retrieve_support_check.py', 'w', encoding='utf-8') as f:
    f.writelines(lines)

print('Done. New lines 239-248:')
for i, l in enumerate(lines[238:248], start=239):
    print(i, repr(l))
