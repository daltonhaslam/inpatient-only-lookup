// Runs CMS's official MS-DRG v44 Java grouper over combination rows.
// Input TSV (stdin or argv[0]): id \t pcs1,pcs2,... \t pdx
// Output TSV (stdout): id \t sex \t sdxProbe \t finalDrg \t finalMdc \t grc
// Each row is grouped for sex F and M, with secondary-dx probes: none, CC (E871), MCC (J9601), MCC (R6521).
// Patient: age 75, discharged home, all POA = Y. Classpath: msdrg-core-44, msdrg-model-v2, msdrg-binary-access,
// gfc-base-api 3.4.9, protobuf-java 3.25.5, slf4j-api 1.7.36.
import com.mmm.his.cer.foundation.model.GfcPoa;
import gov.agency.msdrg.model.v2.MsdrgOption;
import gov.agency.msdrg.model.v2.MsdrgRuntimeOption;
import gov.agency.msdrg.model.v2.RuntimeOptions;
import gov.agency.msdrg.model.v2.enumeration.*;
import gov.agency.msdrg.model.v2.transfer.MsdrgClaim;
import gov.agency.msdrg.model.v2.transfer.input.*;
import gov.agency.msdrg.model.v2.transfer.output.MsdrgOutputData;
import gov.agency.msdrg.v440.MsdrgComponent;
import java.io.*;
import java.util.*;

public class RunGrouper {
  public static void main(String[] args) throws Exception {
    MsdrgRuntimeOption ro = new MsdrgRuntimeOption();
    RuntimeOptions o = new RuntimeOptions();
    o.setPoaReportingExempt(MsdrgHospitalStatusOptionFlag.NON_EXEMPT);
    o.setComputeAffectDrg(MsdrgAffectDrgOptionFlag.COMPUTE);
    o.setMarkingLogicTieBreaker(MarkingLogicTieBreaker.CLINICAL_SIGNIFICANCE);
    ro.put(MsdrgOption.RUNTIME_OPTION_FLAGS, o);
    MsdrgComponent comp = new MsdrgComponent(ro);
    BufferedReader in = new BufferedReader(new InputStreamReader(args.length > 0 ? new FileInputStream(args[0]) : System.in));
    String[][] probes = {{"none"}, {"CC", "E871"}, {"MCC", "J9601"}, {"MCC2", "R6521"}};
    String line;
    while ((line = in.readLine()) != null) {
      if (line.isBlank() || line.startsWith("#")) continue;
      String[] f = line.split("\t");
      for (MsdrgSex sex : new MsdrgSex[] {MsdrgSex.FEMALE, MsdrgSex.MALE}) {
        for (String[] p : probes) {
          List<MsdrgInputPrCode> pr = new ArrayList<>();
          for (String c : f[1].split(",")) pr.add(new MsdrgInputPrCode(c.trim()));
          List<MsdrgInputDxCode> sdx = new ArrayList<>();
          if (p.length > 1) sdx.add(new MsdrgInputDxCode(p[1], GfcPoa.Y));
          MsdrgInput input = MsdrgInput.builder()
              .withPrincipalDiagnosisCode(new MsdrgInputDxCode(f[2], GfcPoa.Y))
              .withAdmissionDiagnosisCode(new MsdrgInputDxCode(f[2], GfcPoa.Y))
              .withAgeInYears(75).withAgeDaysAdmit(0).withAgeDaysDischarge(0)
              .withDischargeStatus(MsdrgDischargeStatus.HOME_SELFCARE_ROUTINE)
              .withSex(sex).withProcedureCodes(pr).withSecondaryDiagnosisCodes(sdx).build();
          MsdrgClaim claim = new MsdrgClaim(input);
          comp.process(claim);
          Optional<MsdrgOutputData> out = claim.getOutput();
          if (out.isEmpty()) { System.out.println(f[0] + "\t" + sex + "\t" + p[0] + "\tNOOUTPUT\t\tNOOUTPUT"); continue; }
          MsdrgOutputData d = out.get();
          System.out.println(String.join("\t", f[0], sex.toString(), p[0],
              // A claim CMS cannot group may carry no final DRG or MDC: print "-" so run.py reports its GRC.
              d.getFinalDrg() == null ? "-" : String.format("%03d", d.getFinalDrg().getValue()),
              d.getFinalMdc() == null ? "-" : String.valueOf(d.getFinalMdc().getValue()),
              String.valueOf(d.getFinalGrc())));
        }
      }
    }
  }
}
