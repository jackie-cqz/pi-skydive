"""Generate a tiny local XLSX. Reopen it independently with the standard library."""
from zipfile import ZipFile, ZIP_DEFLATED
from xml.etree import ElementTree as ET
from sys import argv

main='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
doc='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
rel='http://schemas.openxmlformats.org/package/2006/relationships'
types='application/vnd.openxmlformats-officedocument.spreadsheetml.'
grid=[('品种','数量','单位','合计'),('牡丹',4,'株','=SUM(B2:B3)'),('芍药',7,'株')]
def cells():
    for r,row in enumerate(grid,1):
        line=''
        for c,val in zip('ABCD',row):
            loc=c+str(r)
            if isinstance(val,int): line+=f'<c r="{loc}"><v>{val}</v></c>'
            elif val.startswith('='):line+=f'<c r="{loc}"><f>{val[1:]}</f><v>11</v></c>'
            else:line+=f'<c r="{loc}" t="inlineStr"><is><t>{val}</t></is></c>'
        yield f'<row r="{r}">{line}</row>'
def seed(path):
    with ZipFile(path,'x',ZIP_DEFLATED) as book:
        book.writestr('[Content_Types].xml',f'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="{types}sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="{types}worksheet+xml"/></Types>')
        book.writestr('_rels/.rels',f'<Relationships xmlns="{rel}"><Relationship Id="rId1" Type="{doc}/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        book.writestr('xl/workbook.xml',f'<workbook xmlns="{main}" xmlns:r="{doc}"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="库存" sheetId="1" r:id="rId1"/></sheets></workbook>')
        book.writestr('xl/_rels/workbook.xml.rels',f'<Relationships xmlns="{rel}"><Relationship Id="rId1" Type="{doc}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
        book.writestr('xl/worksheets/sheet1.xml',f'<worksheet xmlns="{main}"><dimension ref="A1:D3"/><sheetViews><sheetView tabSelected="1" workbookViewId="0"><selection activeCell="B3" sqref="B3"/></sheetView></sheetViews><sheetData>{"".join(cells())}</sheetData></worksheet>')
def judge(path,target):
    expected={c+str(r):str(val) for r,row in enumerate(grid,1) for c,val in zip("ABCD",row)}
    expected['B3']=target
    with ZipFile(path) as book:
        def xml(name):
            if book.getinfo(name).file_size>1024*1024:raise ValueError('oversize')
            return ET.fromstring(book.read(name))
        if [s.get('name') for s in xml('xl/workbook.xml').findall('.//{*}sheet')]!=['库存']:return False
        strings=[''.join(e.itertext()) for e in xml('xl/sharedStrings.xml').findall('{*}si')] if 'xl/sharedStrings.xml' in book.namelist() else []
        actual={}
        for cell in xml('xl/worksheets/sheet1.xml').findall('.//{*}c'):
            address=cell.get('r')
            val=cell.findtext('{*}v')
            if address in actual:return False
            if cell.find('{*}f') is not None:
                if val!=str(4+int(target)):return False
                val='='+cell.findtext('{*}f')
            elif cell.get('t')=='s':val=strings[int(val)]
            elif cell.get('t')=='inlineStr':val=cell.findtext('{*}is/{*}t')
            if address in ('B2','B3') and cell.get('t','n')!='n':return False
            if val is not None:actual[address]=val
        return actual==expected
if __name__=='__main__':
    op,path=argv[1:]
    if op=='seed':seed(path)
    if not judge(path,'7' if op=='seed' else '10'):raise SystemExit('workbook mismatch')
